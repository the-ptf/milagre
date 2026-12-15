package cloud.milagre.widgets

import android.content.Context
import androidx.glance.appwidget.updateAll
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class MilagreHomeWidgetsModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("MilagreHomeWidgets")
    Events("widgetRoute")
    OnCreate { WidgetRoute.onSaved = { sendEvent("widgetRoute") } }
    OnDestroy { WidgetRoute.onSaved = null }

    AsyncFunction("writeWidgetsAsync") Coroutine { json: String ->
      WidgetStore.snapshot.write(context, json)
      UsageWidget().updateAll(context)
      CallAngeloWidget().updateAll(context)
    }
    AsyncFunction("writeAngeloAsync") Coroutine { json: String ->
      WidgetStore.angelo.write(context, json)
      CallAngeloWidget().updateAll(context)
    }
    AsyncFunction("takeWidgetRouteAsync") { -> WidgetRoute.take(context) }
  }
}
