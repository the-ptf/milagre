package cloud.milagre.widgets

import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.Dp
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
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import kotlin.math.min

private class Reading(val account: Account, place: List<String>, val online: Boolean, private val now: Long) {
  private val open = account.openLimits(now)
  val limit = open.firstOrNull()
  val stale = account.isStale(now, online)
  val name = (listOf(account.name) + place).joinToString(" · ")
  val shortName = place.firstOrNull() ?: account.name
  val percent = limit?.let(::used)
  private val tone = limit?.tone.takeUnless { stale }

  val ring = if (stale) "ink4" else mapOf("critical" to "red", "warning" to "orange")[tone] ?: "ink"
  val ink = if (stale || limit == null) "ink3" else mapOf("critical" to "redInk", "warning" to "orangeInk")[tone] ?: "ink"

  val detail = when {
    account.limits.isEmpty() -> "No limit"
    limit == null -> "Limit reset ${Clock.ago(account.limits.mapNotNull { it.resetsAt }.maxOrNull() ?: account.readAt, now)}"
    stale -> "Checked ${Clock.ago(account.readAt, now)}"
    else -> listOfNotNull(limit.label, limit.resetsAt?.let { Clock.resets(it, now) }).joinToString(" · ")
  }
  val other = open.getOrNull(1)?.let { "${it.label} ${used(it)}" }

  val spoken = when {
    limit == null && account.limits.isEmpty() -> "$name, no limit to show"
    limit == null -> "$name, not checked since its limit reset"
    stale -> "$name, $percent used, last known ${Clock.ago(account.readAt, now)}"
    else -> "$name, $percent used"
  }

  private fun used(limit: Limit) = "${limit.used.toInt()}%"
}

private fun readings(snapshot: WidgetSnapshot, accounts: List<Account>, now: Long): List<Reading> {
  val severalComputers = accounts.distinctBy { it.computerId }.size > 1
  return accounts.map { account ->
    val computer = snapshot.computers.firstOrNull { it.id == account.computerId }
    val hasTwin = snapshot.accounts.count { it.computerId == account.computerId && it.provider == account.provider } > 1
    val place = listOfNotNull(account.label.takeIf { hasTwin }, computer?.name.takeIf { severalComputers })
    Reading(account, place, computer?.online ?: true, now)
  }
}

private fun note(readings: List<Reading>, shape: UsageShape, now: Long): String? {
  val limited = readings.filter { it.account.limits.isNotEmpty() }
  return when {
    limited.isEmpty() -> null
    limited.none { it.online } -> "Offline"
    limited.all { it.stale } -> Clock.ago(limited.maxOf { it.account.readAt }, now)
    shape == UsageShape.SMALL -> null
    else -> "Used"
  }
}

@Composable
fun AccountsPage(snapshot: WidgetSnapshot, choice: UsageChoice, space: UsageSpace, now: Long) {
  val readings = readings(snapshot, snapshot.picking(choice.accounts, choice.computers), now)
  val computer = readings.firstOrNull()?.account?.computerId ?: snapshot.computers.firstOrNull()?.id
  UsagePage("Accounts", "Analytics", note(readings, space.shape, now), openUsage(computer, tokens = false)) {
    when {
      readings.isEmpty() -> EmptyNote("Open Milagre to show your accounts here.")
      space.shape == UsageShape.SMALL -> SmallAccounts(readings, space)
      space.shape == UsageShape.WIDE -> WideAccounts(readings, space)
      else -> LargeAccounts(readings, space)
    }
  }
}

@Composable
private fun AccountRing(reading: Reading?, size: Dp, logo: Dp, modifier: GlanceModifier = GlanceModifier) {
  val context = LocalContext.current
  Box(modifier.size(size), contentAlignment = Alignment.Center) {
    Image(ImageProvider(ringBitmap(context, size, 1f, if (reading == null) 0.05f else 0.1f)), null, GlanceModifier.size(size), colorFilter = ColorFilter.tint(ink()))
    if (reading == null) return@Box
    reading.limit?.let {
      val used = ringBitmap(context, size, (it.used / 100).toFloat(), 1f)
      Image(ImageProvider(used), null, GlanceModifier.size(size), colorFilter = ColorFilter.tint(ink(reading.ring)))
    }
    ProviderLogo(reading.account.provider, logo, flat = if (reading.stale) ink("ink4") else null)
  }
}

@Composable
private fun SmallAccounts(readings: List<Reading>, space: UsageSpace) {
  val ring = min((space.width - 8) / 2, (space.height - 8) / 2).dp
  Column(GlanceModifier.fillMaxSize()) {
    for (row in 0..1) {
      if (row > 0) Spacer(GlanceModifier.height(8.dp))
      Row(GlanceModifier.fillMaxWidth().defaultWeight(), verticalAlignment = Alignment.CenterVertically) {
        for (column in 0..1) {
          val reading = readings.getOrNull(row * 2 + column)
          Box(GlanceModifier.defaultWeight(), contentAlignment = Alignment.Center) {
            AccountRing(reading, ring, minOf(24.dp, ring / 2), if (reading == null) GlanceModifier else GlanceModifier.semantics { contentDescription = reading.spoken })
          }
        }
      }
    }
  }
}

@Composable
private fun WideAccounts(readings: List<Reading>, space: UsageSpace) {
  val text = 36 * LocalContext.current.resources.configuration.fontScale
  val ring = min((space.width - 36) / 4, space.height - text).coerceAtLeast(24f).dp
  Row(GlanceModifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
    for (index in 0..3) {
      val reading = readings.getOrNull(index)
      Column(GlanceModifier.defaultWeight().fillMaxHeight(), Alignment.CenterVertically, Alignment.CenterHorizontally) {
        AccountRing(reading, ring, minOf(26.dp, ring / 2))
        if (reading == null) {
          Spacer(GlanceModifier.height(text.dp))
        } else {
          Spacer(GlanceModifier.height(2.dp))
          Label(reading.percent ?: "–", reading.ink, 14.sp, strong = true)
          Label(reading.shortName, "ink3", 11.sp)
        }
      }
    }
  }
}

@Composable
private fun LargeAccounts(readings: List<Reading>, space: UsageSpace) {
  val fits = (space.height / 50).toInt().coerceIn(1, 6)
  val shown = readings.take(fits)
  val row = min(76f, space.height / shown.size).dp
  Column(GlanceModifier.fillMaxSize()) {
    for (reading in shown) {
      Row(GlanceModifier.fillMaxWidth().height(row), verticalAlignment = Alignment.CenterVertically) {
        AccountRing(reading, 42.dp, 18.dp)
        Spacer(GlanceModifier.width(12.dp))
        Column(GlanceModifier.defaultWeight()) {
          Row(GlanceModifier.fillMaxWidth()) {
            Label(reading.name, size = 14.sp, strong = true, modifier = GlanceModifier.defaultWeight())
            reading.percent?.let { Label(it, reading.ink, 14.sp, strong = true) }
          }
          Row(GlanceModifier.fillMaxWidth()) {
            Label(reading.detail, "ink3", modifier = GlanceModifier.defaultWeight())
            reading.other?.let { Label(it, "ink3") }
          }
        }
      }
    }
  }
}
