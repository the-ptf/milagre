package cloud.milagre.widgets

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.state.getAppWidgetState
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch

/** Picks what one Usage widget shows. The phone opens it when a widget is added or its settings are tapped. */
class UsageSettingsActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    val result = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
    setResult(RESULT_CANCELED, result)
    val glanceId = runCatching { GlanceAppWidgetManager(this).getGlanceIdBy(widgetId) }.getOrNull() ?: return finish()
    enableEdgeToEdge()
    lifecycleScope.launch {
      val saved = UsageChoice.of(getAppWidgetState(this@UsageSettingsActivity, PreferencesGlanceStateDefinition, glanceId))
      val snapshot = WidgetStore.snapshot.read(this@UsageSettingsActivity).value ?: WidgetSnapshot()
      setContent {
        SettingsTheme(Ink(snapshot.theme)) {
          UsageSettings(snapshot, saved) { choice ->
            lifecycleScope.launch {
              updateAppWidgetState(this@UsageSettingsActivity, glanceId) { choice.copy(switched = false).save(it) }
              UsageWidget().update(this@UsageSettingsActivity, glanceId)
              setResult(RESULT_OK, result)
              finish()
            }
          }
        }
      }
    }
  }
}

@Composable
private fun SettingsTheme(ink: Ink, content: @Composable () -> Unit) {
  val dark = ink.isDark(isSystemInDarkTheme())
  val page = ink.shade("page", dark)
  val text = ink.shade("ink", dark)
  val accent = ink.shade("accent", dark)
  val colors = (if (dark) darkColorScheme() else lightColorScheme()).copy(
    primary = accent,
    onPrimary = page,
    background = page,
    onBackground = text,
    surface = page,
    onSurface = text,
    onSurfaceVariant = ink.shade("ink3", dark),
    outline = ink.shade("ink4", dark),
    secondaryContainer = ink.shade("field", dark),
    onSecondaryContainer = text,
  )
  MaterialTheme(colors, content = content)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun UsageSettings(snapshot: WidgetSnapshot, saved: UsageChoice, onSave: (UsageChoice) -> Unit) {
  var choice by remember { mutableStateOf(saved) }
  Scaffold(
    topBar = { TopAppBar({ Text("Usage widget") }, actions = { TextButton({ onSave(choice) }) { Text("Save") } }) },
  ) { insets ->
    LazyColumn(contentPadding = PaddingValues(top = insets.calculateTopPadding(), bottom = insets.calculateBottomPadding() + 16.dp)) {
      item { Heading("Show") }
      items(UsageShow.entries) { show -> RadioRow(show.label, null, choice.show == show) { choice = choice.copy(show = show) } }
      if (choice.show == UsageShow.ACCOUNTS) {
        accountChoices(snapshot, choice) { choice = it }
      } else if (snapshot.computers.size > 1) {
        item { Heading("Computer") }
        item { RadioRow("Most recently active", null, choice.computer == null) { choice = choice.copy(computer = null) } }
        items(snapshot.computers) { computer ->
          RadioRow(computer.name, if (computer.online) "Online" else "Offline", choice.computer == computer.id) { choice = choice.copy(computer = computer.id) }
        }
      }
    }
  }
}

private fun <T> List<T>.toggle(item: T) = if (item in this) this - item else this + item

private fun LazyListScope.accountChoices(snapshot: WidgetSnapshot, choice: UsageChoice, onChange: (UsageChoice) -> Unit) {
  val several = snapshot.computers.size > 1
  item { Heading("Accounts") }
  if (several) item {
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
      for (computer in snapshot.computers) {
        FilterChip(computer.id in choice.computers, { onChange(filterBy(snapshot, choice, computer)) }, { Text(computer.name) })
      }
    }
  }
  for (computer in snapshot.computers.filter { choice.computers.isEmpty() || it.id in choice.computers }) {
    val accounts = snapshot.accounts.filter { it.computerId == computer.id }
    if (several && accounts.isNotEmpty()) item { Note(computer.name) }
    items(accounts, key = { it.id }) { account ->
      CheckRow(account.name, account.label.takeIf { it != account.name }, account.id in choice.accounts) {
        onChange(choice.copy(accounts = choice.accounts.toggle(account.id)))
      }
    }
  }
  item { Note(if (several) "With none checked, the widget shows the accounts of the computers chosen above, or of the one active last." else "With none checked, the widget picks them itself, those with a limit first.") }
}

private fun filterBy(snapshot: WidgetSnapshot, choice: UsageChoice, computer: Computer): UsageChoice {
  val computers = choice.computers.toggle(computer.id)
  val shown = snapshot.accounts.filter { computers.isEmpty() || it.computerId in computers }.map { it.id }
  return choice.copy(computers = computers, accounts = choice.accounts.filter { it in shown })
}

@Composable
private fun Heading(text: String) {
  Text(
    text,
    Modifier.padding(start = 16.dp, top = 20.dp, end = 16.dp, bottom = 4.dp).semantics { heading() },
    color = MaterialTheme.colorScheme.primary,
    style = MaterialTheme.typography.titleSmall,
  )
}

@Composable
private fun Note(text: String) {
  Text(
    text,
    Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
    color = MaterialTheme.colorScheme.onSurfaceVariant,
    style = MaterialTheme.typography.bodySmall,
  )
}

@Composable
private fun RadioRow(title: String, detail: String?, selected: Boolean, onSelect: () -> Unit) {
  ChoiceRow(title, detail, Modifier.selectable(selected, role = Role.RadioButton, onClick = onSelect)) { RadioButton(selected, null) }
}

@Composable
private fun CheckRow(title: String, detail: String?, checked: Boolean, onToggle: () -> Unit) {
  ChoiceRow(title, detail, Modifier.toggleable(checked, role = Role.Checkbox, onValueChange = { onToggle() })) { Checkbox(checked, null) }
}

@Composable
private fun ChoiceRow(title: String, detail: String?, modifier: Modifier, control: @Composable () -> Unit) {
  Row(modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 6.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
    control()
    Column {
      Text(title, style = MaterialTheme.typography.bodyLarge)
      if (detail != null) Text(detail, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
    }
  }
}
