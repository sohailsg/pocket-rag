package com.ragapp

import android.graphics.BitmapFactory
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import android.graphics.Bitmap
import android.util.Base64
import java.io.File

/** On-device OCR (Latin script) for a local image file. The model ships inside the APK; no network is used. */
class OcrModule(ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

  override fun getName() = "Ocr"

  @ReactMethod
  fun recognize(path: String, promise: Promise) {
    val file = File(path.removePrefix("file://"))
    run(promise, file.name) { BitmapFactory.decodeFile(file.absolutePath) }
  }

  /** Same, for an image embedded in the markdown as a base64 data URI. */
  @ReactMethod
  fun recognizeBase64(data: String, promise: Promise) {
    run(promise, "embedded image") {
      val bytes = Base64.decode(data, Base64.DEFAULT)
      BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }
  }

  private fun run(promise: Promise, label: String, load: () -> Bitmap?) {
    Thread {
      try {
        val bmp = load()
        if (bmp == null) {
          promise.reject("E_DECODE", "Not a readable image: $label")
          return@Thread
        }
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        recognizer.process(InputImage.fromBitmap(bmp, 0))
          .addOnSuccessListener { promise.resolve(it.text); recognizer.close() }
          .addOnFailureListener { promise.reject("E_OCR", it.message ?: it.toString(), it); recognizer.close() }
      } catch (e: Throwable) {
        promise.reject("E_OCR", e.message ?: e.toString(), e)
      }
    }.start()
  }
}
