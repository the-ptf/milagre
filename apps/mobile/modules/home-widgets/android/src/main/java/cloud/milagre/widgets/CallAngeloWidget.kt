package cloud.milagre.widgets

import android.app.Activity
import android.content.Context
import android.graphics.BitmapFactory
import android.os.Bundle
import android.util.Base64
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.unit.ColorProvider

/** Asks the app to call Angelo. Other apps can't start this activity, so only a tap on the widget turns the microphone on. */
class CallAngeloActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    WidgetRoute.save(this, "milagre://call-angelo")
    packageManager.getLaunchIntentForPackage(packageName)?.let(::startActivity)
    finish()
  }
}

class CallAngeloWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val looks = WidgetStore.angelo.read(context)
    val snapshots = WidgetStore.snapshot.read(context)
    provideContent {
      val look by looks.collectAsState()
      val snapshot by snapshots.collectAsState()
      MilagrePage(snapshot?.theme) { CallAngelo(look ?: AngeloLook.fallback) }
    }
  }
}

class CallAngeloWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget = CallAngeloWidget()
}

@Composable
private fun CallAngelo(look: AngeloLook) {
  val size = LocalSize.current
  Box(
    GlanceModifier.milagrePage().clickable(actionStartActivity<CallAngeloActivity>()).semantics { contentDescription = look.call },
    contentAlignment = Alignment.Center,
  ) {
    when {
      size.width < 110.dp -> Mascot(look, minOf(size.width, size.height, 80.dp) - 16.dp)
      size.height < 110.dp -> Row(GlanceModifier.fillMaxSize().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Mascot(look, minOf(size.height - 16.dp, 48.dp))
        Label(look.name, size = 16.sp, strong = true, modifier = GlanceModifier.defaultWeight().padding(horizontal = 8.dp))
        if (size.width >= 150.dp) CallDisc(look)
      }
      else -> Card(look, minOf(size.width * 0.45f, size.height * 0.4f).coerceIn(56.dp, 96.dp))
    }
  }
}

@Composable
private fun Card(look: AngeloLook, mascot: Dp) {
  Column(GlanceModifier.fillMaxSize().padding(start = 10.dp, top = 12.dp, end = 16.dp, bottom = 14.dp)) {
    Row(GlanceModifier.fillMaxWidth()) {
      Mascot(look, mascot)
      Spacer(GlanceModifier.defaultWeight())
      Box(GlanceModifier.padding(top = 4.dp)) { CallDisc(look) }
    }
    Spacer(GlanceModifier.defaultWeight())
    Row {
      Spacer(GlanceModifier.width(6.dp))
      Column {
        Label("Call", "ink3", 13.sp)
        Label(look.name, size = 20.sp, strong = true)
      }
    }
  }
}

@Composable
private fun Mascot(look: AngeloLook, size: Dp) {
  val image = look.image?.let { Base64.decode(it, Base64.DEFAULT) }?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
  val disc = ColorFilter.tint(LocalInk.current.color("field", darkName = "page"))
  val backing = if (look.backed) GlanceModifier.background(ImageProvider(R.drawable.milagre_widget_disc), colorFilter = disc) else GlanceModifier
  Box(backing.size(size), contentAlignment = Alignment.Center) {
    if (image != null) Image(ImageProvider(image), null, GlanceModifier.size(size)) else Glyph(R.drawable.milagre_widget_mark, ink(), size - 16.dp)
  }
}

@Composable
private fun CallDisc(look: AngeloLook) {
  val fill = hex(look.color)?.let { ColorProvider(it) } ?: ink("accent")
  val mark = hex(look.ink)?.let { ColorProvider(it) } ?: ink("page")
  Box(
    GlanceModifier.size(36.dp).background(ImageProvider(R.drawable.milagre_widget_disc), colorFilter = ColorFilter.tint(fill)),
    contentAlignment = Alignment.Center,
  ) { Glyph(R.drawable.milagre_widget_wave, mark, 18.dp) }
}
