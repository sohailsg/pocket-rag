package com.ragapp

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Debug
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Memory numbers for the 4 GB budget work (plan Phase 0): a snapshot, a background peak sampler for one voice turn,
 * and the system's record of why earlier app processes died (to catch low-memory kills, which leave no log of their own).
 */
class SysInfoModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

  override fun getName() = "SysInfo"

  private val am get() = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager

  /** VmRSS / VmHWM from /proc/self/status, in MB (resident set now / peak since process start). */
  private fun procStatus(): Pair<Double, Double> {
    var rss = 0.0
    var hwm = 0.0
    try {
      File("/proc/self/status").forEachLine { l ->
        val kb = l.substringAfter(':').trim().substringBefore(' ').toDoubleOrNull() ?: return@forEachLine
        if (l.startsWith("VmRSS:")) rss = kb / 1024.0
        if (l.startsWith("VmHWM:")) hwm = kb / 1024.0
      }
    } catch (_: Exception) {}
    return rss to hwm
  }

  private fun mb(bytes: Long) = bytes / (1024.0 * 1024.0)
  private fun r1(x: Double) = Math.round(x * 10) / 10.0

  @ReactMethod
  fun memInfo(promise: Promise) {
    try {
      val mi = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
      val (rss, hwm) = procStatus()
      promise.resolve(Arguments.createMap().apply {
        putDouble("rssMb", r1(rss))
        putDouble("hwmMb", r1(hwm))
        putDouble("pssMb", r1(Debug.getPss() / 1024.0))
        putDouble("nativeHeapMb", r1(mb(Debug.getNativeHeapAllocatedSize())))
        putDouble("totalMb", r1(mb(mi.totalMem)))
        putDouble("availMb", r1(mb(mi.availMem)))
        putDouble("thresholdMb", r1(mb(mi.threshold)))
        putBoolean("lowMemory", mi.lowMemory)
        putInt("memoryClassMb", am.memoryClass)
        putInt("largeMemoryClassMb", am.largeMemoryClass)
      })
    } catch (e: Exception) {
      promise.reject("E_MEM", e)
    }
  }

  // ---- peak sampler: one at a time, polls /proc every intervalMs ----
  private val sampling = AtomicBoolean(false)
  @Volatile private var peakRss = 0.0
  @Volatile private var minAvail = Double.MAX_VALUE
  @Volatile private var lowSeen = false
  @Volatile private var samples = 0
  private var sampler: Thread? = null

  @ReactMethod
  fun startPeak(intervalMs: Double, promise: Promise) {
    sampling.set(false)
    sampler?.join(500)
    peakRss = procStatus().first
    minAvail = Double.MAX_VALUE
    lowSeen = false
    samples = 0
    sampling.set(true)
    val iv = intervalMs.toLong().coerceIn(20, 5000)
    sampler = Thread {
      val mi = ActivityManager.MemoryInfo()
      while (sampling.get()) {
        val rss = procStatus().first
        if (rss > peakRss) peakRss = rss
        try {
          am.getMemoryInfo(mi)
          val avail = mb(mi.availMem)
          if (avail < minAvail) minAvail = avail
          if (mi.lowMemory) lowSeen = true
        } catch (_: Exception) {}
        samples++
        try { Thread.sleep(iv) } catch (_: InterruptedException) { break }
      }
    }.apply { name = "SysInfoPeak"; isDaemon = true; start() }
    promise.resolve(true)
  }

  @ReactMethod
  fun stopPeak(promise: Promise) {
    sampling.set(false)
    sampler?.interrupt()
    sampler?.join(500)
    sampler = null
    val rssNow = procStatus().first
    if (rssNow > peakRss) peakRss = rssNow
    promise.resolve(Arguments.createMap().apply {
      putDouble("peakRssMb", r1(peakRss))
      putDouble("minAvailMb", if (minAvail == Double.MAX_VALUE) -1.0 else r1(minAvail))
      putBoolean("lowMemorySeen", lowSeen)
      putInt("samples", samples)
    })
  }

  /** Why recent processes of this app ended (API 30+). REASON_LOW_MEMORY = killed by the low-memory killer. */
  @ReactMethod
  fun exitReasons(max: Double, promise: Promise) {
    val out = Arguments.createArray()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      try {
        for (e in am.getHistoricalProcessExitReasons(null, 0, max.toInt().coerceIn(1, 20))) {
          out.pushMap(Arguments.createMap().apply {
            putDouble("at", e.timestamp.toDouble())
            putString("reason", reasonName(e.reason))
            putString("description", e.description ?: "")
            putDouble("pssMb", r1(e.pss / 1024.0))
            putDouble("rssMb", r1(e.rss / 1024.0))
          })
        }
      } catch (_: Exception) {}
    }
    promise.resolve(out)
  }

  private fun reasonName(r: Int) = when (r) {
    ApplicationExitInfo.REASON_LOW_MEMORY -> "low_memory"
    ApplicationExitInfo.REASON_CRASH -> "crash"
    ApplicationExitInfo.REASON_CRASH_NATIVE -> "crash_native"
    ApplicationExitInfo.REASON_ANR -> "anr"
    ApplicationExitInfo.REASON_EXIT_SELF -> "exit_self"
    ApplicationExitInfo.REASON_SIGNALED -> "signaled"
    ApplicationExitInfo.REASON_USER_REQUESTED -> "user_requested"
    ApplicationExitInfo.REASON_USER_STOPPED -> "user_stopped"
    ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "excessive_resource"
    ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "dependency_died"
    ApplicationExitInfo.REASON_OTHER -> "other"
    else -> "code_$r"
  }

  override fun invalidate() {
    sampling.set(false)
    sampler?.interrupt()
    super.invalidate()
  }
}
