package cloud.milagre.widgets

import android.content.Context
import androidx.core.content.edit
import androidx.core.util.AtomicFile
import java.io.File
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** One file the app writes and the widgets read. It stays out of backups, because it names computers and accounts. */
class WidgetFile<T>(private val name: String, private val empty: T, private val parse: (String) -> T) {
  private val value = MutableStateFlow<T?>(null)

  fun read(context: Context): StateFlow<T?> {
    if (value.value == null) value.compareAndSet(null, runCatching { parse(String(file(context).readFully())) }.getOrDefault(empty))
    return value
  }

  fun write(context: Context, json: String) {
    val parsed = parse(json)
    val file = file(context)
    val stream = file.startWrite()
    try {
      stream.write(json.toByteArray())
      file.finishWrite(stream)
    } catch (failure: Exception) {
      file.failWrite(stream)
      throw failure
    }
    value.value = parsed
  }

  private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, name))
}

object WidgetStore {
  val snapshot = WidgetFile("widget-snapshot.json", WidgetSnapshot(), WidgetSnapshot::parse)
  val angelo = WidgetFile("widget-angelo.json", AngeloLook.fallback, AngeloLook::parse)
}

/** What a tap on a widget asked the app to open, kept for a minute. Only a widget can save one: links from other apps don't come through here. */
object WidgetRoute {
  private const val ROUTE = "route"
  private const val SAVED_AT = "savedAt"
  private const val LIFETIME = 60_000L
  var onSaved: (() -> Unit)? = null

  private fun saved(context: Context) = context.getSharedPreferences("milagre-widget-route", Context.MODE_PRIVATE)

  fun save(context: Context, url: String) {
    saved(context).edit(commit = true) {
      putString(ROUTE, url)
      putLong(SAVED_AT, System.currentTimeMillis())
    }
    onSaved?.invoke()
  }

  fun take(context: Context): String? {
    val saved = saved(context)
    val route = saved.getString(ROUTE, null) ?: return null
    val age = System.currentTimeMillis() - saved.getLong(SAVED_AT, 0)
    saved.edit(commit = true) { clear() }
    return route.takeIf { age in 0 until LIFETIME }
  }
}
