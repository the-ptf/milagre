package cloud.milagre.widgets

import android.text.format.DateFormat
import androidx.annotation.DrawableRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.appwidget.appWidgetBackground
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.size
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import java.util.Date
import java.util.Locale

private val MILAGRE_BLUE = Theme(
  mode = "system",
  light = mapOf(
    "page" to "#f4f9fe", "field" to "#e8edf2", "ink" to "#1c222b", "ink2" to "#4b515a", "ink3" to "#60656d", "ink4" to "#8c929a",
    "orange" to "#ef720d", "orangeInk" to "#ba4100", "red" to "#e3474c", "redInk" to "#c62935", "accent" to "#007df3",
  ),
  dark = mapOf(
    "page" to "#0d1624", "field" to "#212c3c", "ink" to "#e9eff7", "ink2" to "#abb2bd", "ink3" to "#939ca9", "ink4" to "#646c79",
    "orange" to "#f68f3c", "orangeInk" to "#f68f3c", "red" to "#ee5c61", "redInk" to "#fd696d", "accent" to "#3e9afd",
  ),
)

fun hex(value: String): Color? = value.takeIf { it.length == 7 && it[0] == '#' }?.drop(1)?.toLongOrNull(16)?.let { Color(0xff000000 or it) }

/** Milagre's colors, which follow the phone between light and dark unless the owner chose one in Milagre. */
class Ink(theme: Theme?) {
  private val theme = theme ?: MILAGRE_BLUE

  fun shade(name: String, dark: Boolean): Color {
    val scheme = if (dark) theme.dark else theme.light
    val fallback = if (dark) MILAGRE_BLUE.dark else MILAGRE_BLUE.light
    return scheme[name]?.let(::hex) ?: hex(fallback.getValue(name))!!
  }

  fun isDark(phoneIsDark: Boolean) = when (theme.mode) {
    "dark" -> true
    "light" -> false
    else -> phoneIsDark
  }

  fun color(name: String, darkName: String = name): ColorProvider {
    val shown = { phoneIsDark: Boolean -> isDark(phoneIsDark).let { shade(if (it) darkName else name, it) } }
    return ColorProvider(day = shown(false), night = shown(true))
  }
}

val LocalInk = staticCompositionLocalOf { Ink(null) }

@Composable
fun ink(name: String = "ink") = LocalInk.current.color(name)

@Composable
fun MilagrePage(theme: Theme?, content: @Composable () -> Unit) {
  CompositionLocalProvider(LocalInk provides Ink(theme), content = content)
}

@Composable
fun GlanceModifier.milagrePage() =
  fillMaxSize().appWidgetBackground().background(ImageProvider(R.drawable.milagre_widget_page), colorFilter = ColorFilter.tint(ink("page")))

@Composable
fun Label(
  text: String,
  color: String = "ink",
  size: TextUnit = 12.sp,
  strong: Boolean = false,
  modifier: GlanceModifier = GlanceModifier,
) {
  Text(text, modifier, TextStyle(ink(color), size, if (strong) FontWeight.Medium else FontWeight.Normal), maxLines = 1)
}

@Composable
fun Glyph(@DrawableRes drawable: Int, color: ColorProvider, size: Dp, modifier: GlanceModifier = GlanceModifier) {
  Image(ImageProvider(drawable), null, modifier.size(size), colorFilter = ColorFilter.tint(color))
}

/** An agent's logo in its brand color, or as a flat shape in the color given. */
@Composable
fun ProviderLogo(provider: String, size: Dp, flat: ColorProvider? = null) {
  val (drawable, branded) = when (provider) {
    "claude" -> R.drawable.milagre_widget_logo_claude to true
    "codex" -> R.drawable.milagre_widget_logo_codex to true
    "antigravity" -> R.drawable.milagre_widget_logo_antigravity to true
    "kiro" -> R.drawable.milagre_widget_logo_kiro to true
    "grok" -> R.drawable.milagre_widget_logo_grok to false
    "opencode" -> R.drawable.milagre_widget_logo_opencode to false
    "pi" -> R.drawable.milagre_widget_logo_pi to false
    else -> R.drawable.milagre_widget_mark to false
  }
  if (branded && flat == null) Image(ImageProvider(drawable), null, GlanceModifier.size(size)) else Glyph(drawable, flat ?: ink(), size)
}

object Clock {
  private const val HOUR = 60
  private const val DAY = 24 * HOUR

  fun ago(at: Long, now: Long): String {
    val minutes = maxOf(0, (now - at) / 60_000)
    return when {
      minutes < 1 -> "just now"
      minutes < HOUR -> "$minutes min ago"
      minutes < DAY -> "${minutes / HOUR} h ago"
      else -> "${minutes / DAY} d ago"
    }
  }

  fun resets(at: Long, now: Long): String {
    val minutes = maxOf(1, (at - now + 59_999) / 60_000)
    return when {
      minutes < HOUR -> "resets in ${minutes}m"
      minutes < DAY -> "resets in ${minutes / HOUR}h ${minutes % HOUR}m"
      minutes < 6 * DAY -> "resets ${day("EEE", at)}"
      else -> "resets ${day("MMMd", at)}"
    }
  }

  private fun day(skeleton: String, at: Long) = DateFormat.format(DateFormat.getBestDateTimePattern(Locale.getDefault(), skeleton), Date(at))
}
