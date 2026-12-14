package cloud.milagre.parakeet

import android.net.Uri
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineTransducerModelConfig
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

class MilagreParakeetModule : Module() {
  private var recognizer: OfflineRecognizer? = null

  override fun definition() = ModuleDefinition {
    Name("MilagreParakeet")

    AsyncFunction("load") { directory: String ->
      synchronized(this@MilagreParakeetModule) {
        if (recognizer != null) return@AsyncFunction
        val folder = File(Uri.parse(directory).path ?: directory)
        val file = { name: String -> File(folder, name).absolutePath }
        recognizer = OfflineRecognizer(
          null,
          OfflineRecognizerConfig(
            featConfig = FeatureConfig(sampleRate = 16000, featureDim = 80),
            modelConfig = OfflineModelConfig(
              transducer = OfflineTransducerModelConfig(
                encoder = file("encoder.int8.onnx"),
                decoder = file("decoder.int8.onnx"),
                joiner = file("joiner.int8.onnx"),
              ),
              tokens = file("tokens.txt"),
              numThreads = Runtime.getRuntime().availableProcessors().coerceIn(1, 4),
              modelType = "nemo_transducer",
            ),
            decodingMethod = "greedy_search",
          ),
        )
      }
    }

    AsyncFunction("transcribe") { pcm: ByteArray ->
      synchronized(this@MilagreParakeetModule) {
        val loaded = recognizer ?: throw CodedException("ERR_PARAKEET_NOT_LOADED", "Parakeet isn't loaded", null)
        val shorts = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        val samples = FloatArray(shorts.remaining()) { shorts.get(it) / 32768f }
        val stream = loaded.createStream()
        try {
          stream.acceptWaveform(samples, 16000)
          loaded.decode(stream)
          loaded.getResult(stream).text.trim()
        } finally {
          stream.release()
        }
      }
    }

    AsyncFunction("unload") {
      synchronized(this@MilagreParakeetModule) {
        recognizer?.release()
        recognizer = null
      }
    }

    OnDestroy {
      synchronized(this@MilagreParakeetModule) {
        recognizer?.release()
        recognizer = null
      }
    }
  }
}
