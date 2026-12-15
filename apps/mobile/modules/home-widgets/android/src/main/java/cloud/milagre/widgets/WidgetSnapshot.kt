package cloud.milagre.widgets

import org.json.JSONArray
import org.json.JSONObject

data class Computer(val id: String, val name: String, val online: Boolean)

data class Limit(val label: String, val used: Double, val tone: String, val resetsAt: Long?)

data class Account(
  val id: String,
  val computerId: String,
  val provider: String,
  val name: String,
  val label: String,
  val limits: List<Limit>,
  val readAt: Long,
  val failed: Boolean,
) {
  fun openLimits(now: Long) = limits.filter { (it.resetsAt ?: Long.MAX_VALUE) > now }.sortedByDescending { it.used }

  fun isStale(now: Long, online: Boolean) =
    !online || failed || (limits.isNotEmpty() && openLimits(now).isEmpty()) || now - readAt >= STALE_AFTER
}

data class AgentShare(val provider: String, val name: String, val color: String, val share: Double)

data class Week(val month: String?, val levels: List<Int>)

data class ModelUse(val provider: String, val name: String, val value: String)

data class Figures(
  val total: String,
  val unit: String?,
  val details: List<String>,
  val agents: List<AgentShare>,
  val weeks: List<Week>,
  val quarter: String,
  val activeDays: String,
  val busiestDay: String?,
  val models: List<ModelUse>,
)

data class Analytics(val computerId: String, val readAt: Long, val cost: Figures, val tokens: Figures) {
  fun isStale(now: Long) = now - readAt >= STALE_AFTER
}

data class Theme(val mode: String, val light: Map<String, String>, val dark: Map<String, String>)

/** The parts of `WidgetSnapshot` in `@milagre/shared/widget-snapshot` the Android widgets draw. */
data class WidgetSnapshot(
  val computers: List<Computer> = emptyList(),
  val accounts: List<Account> = emptyList(),
  val analytics: List<Analytics> = emptyList(),
  val theme: Theme? = null,
) {
  fun computer(id: String?) = computers.firstOrNull { it.id == id } ?: computers.firstOrNull()

  /** The accounts picked, or all of the computers picked, or all of the computer that was active last. */
  fun picking(accountIds: List<String>, computerIds: List<String>): List<Account> {
    val picks = accountIds.mapNotNull { id -> accounts.firstOrNull { it.id == id } }
    val ofComputers = computerIds.flatMap { id -> accounts.filter { it.computerId == id } }
    return picks.ifEmpty { ofComputers.ifEmpty { accounts.filter { it.computerId == computers.firstOrNull()?.id } } }
  }

  companion object {
    fun parse(json: String): WidgetSnapshot {
      val root = JSONObject(json)
      if (root.optInt("version") != 1) return WidgetSnapshot()
      return WidgetSnapshot(
        computers = root.each("computers") { Computer(it.getString("id"), it.getString("name"), it.getBoolean("online")) },
        accounts = root.each("accounts", ::account),
        analytics = root.each("analytics") {
          Analytics(it.getString("computerId"), it.getLong("readAt"), figures(it.getJSONObject("cost")), figures(it.getJSONObject("tokens")))
        },
        theme = root.optJSONObject("theme")?.let { Theme(it.getString("mode"), colors(it.getJSONObject("light")), colors(it.getJSONObject("dark"))) },
      )
    }

    private fun account(item: JSONObject) = Account(
      id = item.getString("id"),
      computerId = item.getString("computerId"),
      provider = item.getString("provider"),
      name = item.getString("name"),
      label = item.getString("label"),
      limits = item.each("limits") {
        Limit(it.getString("label"), it.getDouble("used"), it.getString("tone"), if (it.isNull("resetsAt")) null else it.getLong("resetsAt"))
      },
      readAt = item.getLong("readAt"),
      failed = item.getBoolean("failed"),
    )

    private fun figures(item: JSONObject): Figures {
      val quarter = item.getJSONObject("quarter")
      return Figures(
        total = item.getString("total"),
        unit = item.text("unit"),
        details = item.getJSONArray("details").let { list -> List(list.length(), list::getString) },
        agents = item.each("agents") { AgentShare(it.getString("provider"), it.getString("name"), it.getString("color"), it.getDouble("share")) },
        weeks = item.each("weeks") { week -> Week(week.text("month"), week.getJSONArray("levels").let { list -> List(list.length(), list::getInt) }) },
        quarter = quarter.getString("total"),
        activeDays = quarter.getString("active"),
        busiestDay = quarter.text("busiest"),
        models = item.each("models") { ModelUse(it.getString("provider"), it.getString("name"), it.getString("value")) },
      )
    }

    private fun colors(item: JSONObject) = item.keys().asSequence().associateWith(item::getString)

    private fun JSONObject.text(name: String) = if (isNull(name)) null else getString(name)

    private fun <T> JSONObject.each(name: String, make: (JSONObject) -> T): List<T> {
      val list = optJSONArray(name) ?: JSONArray()
      return List(list.length()) { make(list.getJSONObject(it)) }
    }
  }
}

data class AngeloLook(val name: String, val color: String, val ink: String, val backed: Boolean, val image: String?) {
  val call get() = "Call $name"

  companion object {
    val fallback = AngeloLook(name = "Angelo", color = "#3e9afd", ink = "#ffffff", backed = false, image = null)

    fun parse(json: String): AngeloLook {
      val item = JSONObject(json)
      return AngeloLook(item.getString("name"), item.getString("color"), item.getString("ink"), item.getBoolean("backed"), item.getString("image"))
    }
  }
}

private const val STALE_AFTER = 60 * 60_000L
