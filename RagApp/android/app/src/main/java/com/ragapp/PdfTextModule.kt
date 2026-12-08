package com.ragapp

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.text.PDFTextStripper
import java.io.File

/** Extracts text from a local PDF file, one string per page. Runs off the UI thread. */
class PdfTextModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

  override fun getName() = "PdfText"

  @ReactMethod
  fun extract(path: String, promise: Promise) {
    Thread {
      try {
        PDFBoxResourceLoader.init(ctx.applicationContext)
        val file = File(path.removePrefix("file://"))
        if (!file.exists()) {
          promise.reject("E_NOT_FOUND", "File not found: $path")
          return@Thread
        }
        PDDocument.load(file).use { doc ->
          if (doc.isEncrypted) {
            promise.reject("E_ENCRYPTED", "PDF is password protected")
            return@use
          }
          val stripper = PDFTextStripper()
          val pages = Arguments.createArray()
          for (i in 1..doc.numberOfPages) {
            stripper.startPage = i
            stripper.endPage = i
            pages.pushString(stripper.getText(doc))
          }
          promise.resolve(pages)
        }
      } catch (e: Throwable) {
        promise.reject("E_PDF", e.message ?: e.toString(), e)
      }
    }.start()
  }
}

class PdfTextPackage : ReactPackage {
  override fun createNativeModules(c: ReactApplicationContext): List<NativeModule> =
    listOf(PdfTextModule(c), ModelFilesModule(c), OcrModule(c), SpeechModule(c), AudioRecModule(c), PiperTtsModule(c), SysInfoModule(c))

  override fun createViewManagers(c: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
