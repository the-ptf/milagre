package cloud.milagre.widgets

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Dp
import kotlin.math.max
import kotlin.math.min

/** White shapes for the widgets to tint, so the phone can switch them between light and dark by itself. */
private class Drawing(context: Context, width: Dp, height: Dp) {
  private val density = context.resources.displayMetrics.density
  val textScale = density * context.resources.configuration.fontScale
  val width = max(1f, width.value * density)
  val height = max(1f, height.value * density)
  val bitmap: Bitmap = Bitmap.createBitmap(this.width.toInt(), this.height.toInt(), Bitmap.Config.ARGB_8888)
  val canvas = Canvas(bitmap)
  val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = android.graphics.Color.WHITE }

  fun px(dp: Float) = dp * density

  fun opacity(value: Float) = paint.apply { alpha = (value * 255).toInt() }
}

const val RING_WIDTH = 5f

fun ringBitmap(context: Context, size: Dp, share: Float, opacity: Float): Bitmap = Drawing(context, size, size).run {
  val line = px(RING_WIDTH)
  opacity(opacity).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.ROUND
    strokeWidth = line
  }
  canvas.drawArc(RectF(line / 2, line / 2, width - line / 2, height - line / 2), -90f, 360 * share.coerceIn(0.001f, 1f), false, paint)
  bitmap
}

fun splitBitmap(context: Context, width: Dp, height: Dp, agents: List<AgentShare>): Bitmap = Drawing(context, width, height).run {
  val gap = px(2f)
  val least = px(height.value)
  val room = this.width - gap * (agents.size - 1)
  val (small, large) = agents.partition { room * it.share < least }
  val rest = max(0.01, large.sumOf { it.share })
  var left = 0f
  for (agent in agents) {
    val part = if (agent in small) least else ((room - least * small.size) * agent.share / rest).toFloat()
    paint.color = (hex(agent.color) ?: Color.Gray).toArgb()
    canvas.drawRoundRect(left, 0f, left + part, this.height, this.height / 2, this.height / 2, paint)
    left += part + gap
  }
  bitmap
}

enum class CalendarLayer { QUIET, BUSY, MONTHS }

private val SHADES = listOf(0.2f, 0.38f, 0.56f, 0.76f, 1f)
private const val CELL_GAP = 3f
private const val MONTHS_HEIGHT = 16f

/** How wide a calendar this tall wants to be. */
fun calendarWidth(height: Float, weeks: Int) = max(1f, (height - MONTHS_HEIGHT - CELL_GAP * 6) / 7) * weeks + CELL_GAP * max(0, weeks - 1)

/** How tall a calendar this wide gets. */
fun calendarHeight(width: Float, weeks: Int) = max(1f, (width - CELL_GAP * max(0, weeks - 1)) / max(1, weeks)) * 7 + CELL_GAP * 6 + MONTHS_HEIGHT

fun calendarBitmap(context: Context, width: Dp, height: Dp, weeks: List<Week>, layer: CalendarLayer): Bitmap = Drawing(context, width, height).run {
  val gap = px(CELL_GAP)
  val top = px(MONTHS_HEIGHT)
  val count = max(1, weeks.size)
  val cell = max(1f, min((this.width - gap * (count - 1)) / count, (this.height - top - gap * 6) / 7))
  paint.textSize = min(11 * textScale, px(MONTHS_HEIGHT - CELL_GAP))
  weeks.forEachIndexed { column, week ->
    val x = column * (cell + gap)
    if (layer == CalendarLayer.MONTHS) {
      week.month?.let { canvas.drawText(it, x, -paint.ascent(), opacity(1f)) }
      return@forEachIndexed
    }
    week.levels.forEachIndexed { row, level ->
      if (level < 0 || (level == 0) != (layer == CalendarLayer.QUIET)) return@forEachIndexed
      val y = top + row * (cell + gap)
      val shade = if (level == 0) 0.09f else SHADES[min(level, SHADES.size) - 1]
      canvas.drawRoundRect(x, y, x + cell, y + cell, cell / 4, cell / 4, opacity(shade))
    }
  }
  bitmap
}
