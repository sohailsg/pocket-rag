# Native code looks these up by name.
-keep class com.k2fsa.sherpa.onnx.** { *; }
-keep class ai.onnxruntime.** { *; }
-keep class androidx.sqlite.driver.bundled.** { *; }
-keep class com.localvoicerag.core.llm.** { *; }
# Optional compressors that commons-compress refers to but we do not use.
-dontwarn org.apache.commons.compress.**
-dontwarn org.tukaani.xz.**
-dontwarn org.brotli.dec.**
-dontwarn com.github.luben.zstd.**
-dontwarn org.objectweb.asm.**
