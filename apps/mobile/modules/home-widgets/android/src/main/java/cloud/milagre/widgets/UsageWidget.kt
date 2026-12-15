package cloud.milagre.widgets

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.ActionParameters
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.text.Text
import androidx.glance.text.TextStyle

enum class UsageShow(val label: String) {
  COST("Cost"),
  TOKENS("Tokens"),
  ACCOUNTS("Accounts"),
}

/** What one Usage widget was set to show. [switched] is true once its title was tapped, and turns it to the other page. */
data class UsageChoice(
  val show: UsageShow = UsageShow.COST,
  val computer: String? = null,
  val computers: List<String> = emptyList(),
  val accounts: List<String> = emptyList(),
  val switched: Boolean = false,
) {
  val showsAccounts get() = (show == UsageShow.ACCOUNTS) != switched

  fun save(state: MutablePreferences) {
    state[SHOW] = show.name
    state[COMPUTER] = computer.orEmpty()
    state[COMPUTERS] = computers.joinToString("\n")
    state[ACCOUNTS] = accounts.joinToString("\n")
    state[SWITCHED] = switched.toString()
  }

  companion object {
    private val SHOW = stringPreferencesKey("show")
    private val COMPUTER = stringPreferencesKey("computer")
    private val COMPUTERS = stringPreferencesKey("computers")
    private val ACCOUNTS = stringPreferencesKey("accounts")
    private val SWITCHED = stringPreferencesKey("switched")

    fun of(state: Preferences) = UsageChoice(
      show = UsageShow.entries.firstOrNull { it.name == state[SHOW] } ?: UsageShow.COST,
      computer = state[COMPUTER]?.ifEmpty { null },
      computers = state.list(COMPUTERS),
      accounts = state.list(ACCOUNTS),
      switched = state[SWITCHED].toBoolean(),
    )

    private fun Preferences.list(key: Preferences.Key<String>) = this[key].orEmpty().split("\n").filter(String::isNotEmpty)
  }
}

class SwitchUsagePage : ActionCallback {
  override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
    updateAppWidgetState(context, glanceId) { state -> UsageChoice.of(state).let { it.copy(switched = !it.switched).save(state) } }
    UsageWidget().update(context, glanceId)
  }
}

enum class UsageShape { SMALL, WIDE, LARGE }

const val PAGE_PADDING = 16
const val HEADER_HEIGHT = 40
private const val HEADER_TOP = 4

/** The room under a Usage widget's title, and the layout that fits it. */
data class UsageSpace(val shape: UsageShape, val width: Float, val height: Float) {
  companion object {
    fun of(size: DpSize): UsageSpace {
      val shape = when {
        size.width < 230.dp -> UsageShape.SMALL
        size.height < 270.dp -> UsageShape.WIDE
        else -> UsageShape.LARGE
      }
      return UsageSpace(shape, size.width.value - PAGE_PADDING * 2, size.height.value - HEADER_TOP - HEADER_HEIGHT - PAGE_PADDING)
    }
  }
}

class UsageWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val file = WidgetStore.snapshot.read(context)
    provideContent {
      val snapshot by file.collectAsState()
      val choice = UsageChoice.of(currentState())
      UsageContent(snapshot ?: WidgetSnapshot(), choice, System.currentTimeMillis())
    }
  }
}

class UsageWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget = UsageWidget()
}

@Composable
private fun UsageContent(snapshot: WidgetSnapshot, choice: UsageChoice, now: Long) {
  val space = UsageSpace.of(LocalSize.current)
  MilagrePage(snapshot.theme) {
    if (choice.showsAccounts) AccountsPage(snapshot, choice, space, now) else AnalyticsPage(snapshot, choice, space, now)
  }
}

@Composable
fun UsagePage(title: String, other: String, note: String?, open: Action, content: @Composable () -> Unit) {
  Column(GlanceModifier.milagrePage().clickable(open).padding(PAGE_PADDING.dp, HEADER_TOP.dp, PAGE_PADDING.dp, PAGE_PADDING.dp)) {
    Row(GlanceModifier.fillMaxWidth().height(HEADER_HEIGHT.dp), verticalAlignment = Alignment.CenterVertically) {
      Row(
        GlanceModifier.fillMaxHeight().padding(end = 12.dp).clickable(actionRunCallback<SwitchUsagePage>()).semantics {
          contentDescription = "$title. Switch to $other"
        },
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Label(title, size = 13.sp, strong = true)
        Spacer(GlanceModifier.width(3.dp))
        Glyph(R.drawable.milagre_widget_switch, ink("ink3"), 12.dp)
      }
      Spacer(GlanceModifier.defaultWeight())
      if (note != null) Label(note, "ink3", 11.sp)
    }
    Box(GlanceModifier.fillMaxSize()) { content() }
  }
}

@Composable
fun EmptyNote(text: String) {
  Box(GlanceModifier.fillMaxSize(), contentAlignment = Alignment.CenterStart) {
    Text(text, style = TextStyle(ink("ink3"), 13.sp))
  }
}

/** Opens Usage in the app on this computer, on its token usage when [tokens]. */
@Composable
fun openUsage(computer: String?, tokens: Boolean): Action {
  val link = Uri.Builder().scheme("milagre").authority("plan-usage")
  computer?.let { link.appendQueryParameter("computer", it) }
  if (tokens) link.appendQueryParameter("show", "tokens")
  return actionStartActivity(Intent(Intent.ACTION_VIEW, link.build()).setPackage(LocalContext.current.packageName))
}
