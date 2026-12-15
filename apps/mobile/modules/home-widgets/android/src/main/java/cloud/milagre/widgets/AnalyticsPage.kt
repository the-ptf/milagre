package cloud.milagre.widgets

import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.ContentScale
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.unit.ColorProvider
import kotlin.math.min
import kotlin.math.roundToInt

@Composable
fun AnalyticsPage(snapshot: WidgetSnapshot, choice: UsageChoice, space: UsageSpace, now: Long) {
  val computer = snapshot.computer(choice.computer)
  val analytics = snapshot.analytics.firstOrNull { it.computerId == computer?.id }
  val stale = analytics?.isStale(now) ?: false
  val place = computer?.name.takeIf { snapshot.computers.size > 1 }
  val age = if (analytics != null && stale) Clock.ago(analytics.readAt, now) else null
  val note = listOfNotNull(place.takeIf { space.shape != UsageShape.SMALL }, age).joinToString(" · ").ifEmpty { null }
  UsagePage("Analytics", "Accounts", note, openUsage(computer?.id, tokens = true)) {
    val figures = if (choice.show == UsageShow.TOKENS) analytics?.tokens else analytics?.cost
    when {
      figures == null -> EmptyNote("Open Milagre to show this computer's usage here.")
      space.shape == UsageShape.SMALL -> SmallAnalytics(figures, stale, place, space)
      space.shape == UsageShape.WIDE -> WideAnalytics(figures, stale, space)
      else -> LargeAnalytics(figures, stale, space)
    }
  }
}

private fun number(stale: Boolean) = if (stale) "ink3" else "ink"

@Composable
private fun UsageTotal(figures: Figures, stale: Boolean, size: TextUnit = 22.sp) {
  Row(verticalAlignment = Alignment.Bottom) {
    Label(figures.total, number(stale), size, strong = true)
    figures.unit?.let { Label(it, "ink2", modifier = GlanceModifier.padding(start = 3.dp, bottom = 3.dp)) }
  }
}

private fun percent(share: Double) = if (share < 0.01) "<1%" else "${(share * 100).roundToInt()}%"

@Composable
private fun UsageSplit(agents: List<AgentShare>, width: Float, named: Boolean) {
  Column(GlanceModifier.fillMaxWidth()) {
    if (agents.isNotEmpty()) Image(ImageProvider(splitBitmap(LocalContext.current, width.dp, 8.dp, agents)), null, GlanceModifier.fillMaxWidth().height(8.dp), ContentScale.FillBounds)
    Spacer(GlanceModifier.height(6.dp))
    Row(verticalAlignment = Alignment.CenterVertically) {
      for (agent in agents) {
        if (named) {
          val dot = hex(agent.color)?.let { ColorProvider(it) } ?: ink("ink4")
          Glyph(R.drawable.milagre_widget_disc, dot, 6.dp)
        } else {
          ProviderLogo(agent.provider, 11.dp)
        }
        Spacer(GlanceModifier.width(4.dp))
        Label(if (named) "${agent.name} ${percent(agent.share)}" else percent(agent.share), "ink2", 11.sp, modifier = GlanceModifier.padding(end = 10.dp))
      }
    }
  }
}

@Composable
private fun UsageCalendar(weeks: List<Week>, width: Float, height: Float) {
  val context = LocalContext.current
  val colors = mapOf(CalendarLayer.QUIET to ink(), CalendarLayer.BUSY to ink("accent"), CalendarLayer.MONTHS to ink("ink3"))
  Box(GlanceModifier.size(width.dp, height.dp)) {
    for ((layer, color) in colors) {
      val drawing = calendarBitmap(context, width.dp, height.dp, weeks, layer)
      Image(ImageProvider(drawing), null, GlanceModifier.size(width.dp, height.dp), colorFilter = ColorFilter.tint(color))
    }
  }
}

@Composable
private fun SmallAnalytics(figures: Figures, stale: Boolean, place: String?, space: UsageSpace) {
  Column(GlanceModifier.fillMaxSize()) {
    UsageTotal(figures, stale)
    Label("Past 7 days", "ink2")
    (place ?: figures.details.firstOrNull())?.let { Label(it, "ink3") }
    Spacer(GlanceModifier.defaultWeight())
    UsageSplit(figures.agents, space.width, named = false)
  }
}

@Composable
private fun WideAnalytics(figures: Figures, stale: Boolean, space: UsageSpace) {
  val calendar = min(space.width * 0.62f, calendarWidth(space.height, figures.weeks.size))
  Row(GlanceModifier.fillMaxSize()) {
    UsageCalendar(figures.weeks, calendar, space.height)
    Spacer(GlanceModifier.width(16.dp))
    Column(GlanceModifier.defaultWeight().fillMaxHeight()) {
      UsageTotal(figures, stale)
      Label("Past 7 days", "ink2")
      Spacer(GlanceModifier.defaultWeight())
      Label(figures.quarter, number(stale), 14.sp, strong = true)
      Label("Past 90 days", "ink2")
      Label(figures.activeDays, "ink3")
    }
  }
}

private const val LARGE_TEXT = 166
private const val LARGE_GAPS = 46

@Composable
private fun LargeAnalytics(figures: Figures, stale: Boolean, space: UsageSpace) {
  val text = LARGE_TEXT * LocalContext.current.resources.configuration.fontScale
  val room = (space.height - text - LARGE_GAPS).coerceAtLeast(60f)
  val width = min(space.width - 112, calendarWidth(room, figures.weeks.size))
  val height = min(room, calendarHeight(width, figures.weeks.size))
  Column(GlanceModifier.fillMaxSize()) {
    Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
      UsageTotal(figures, stale, 26.sp)
      Label("Past 7 days", "ink2", modifier = GlanceModifier.padding(start = 6.dp, bottom = 4.dp))
    }
    Label(figures.details.joinToString(" · "), "ink3")
    Spacer(GlanceModifier.height(8.dp))
    UsageSplit(figures.agents, space.width, named = true)
    Spacer(GlanceModifier.height(12.dp))
    Row(GlanceModifier.fillMaxWidth().defaultWeight(), verticalAlignment = Alignment.CenterVertically) {
      UsageCalendar(figures.weeks, width, height)
      Spacer(GlanceModifier.width(12.dp))
      Column(GlanceModifier.defaultWeight().height(height.dp)) {
        Label(figures.quarter, number(stale), 14.sp, strong = true)
        Label("Past 90 days", "ink2")
        Label(figures.activeDays, "ink3")
        figures.busiestDay?.takeIf { height > 100 }?.let {
          Label("Busiest day", "ink2", modifier = GlanceModifier.padding(top = 8.dp))
          Label(it, "ink3")
        }
      }
    }
    Spacer(GlanceModifier.height(8.dp))
    Column(GlanceModifier.fillMaxWidth()) {
      for (model in figures.models) {
        Row(GlanceModifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
          ProviderLogo(model.provider, 12.dp)
          Label(model.name, "ink2", modifier = GlanceModifier.defaultWeight().padding(start = 6.dp, end = 8.dp))
          Label(model.value)
        }
      }
    }
  }
}
