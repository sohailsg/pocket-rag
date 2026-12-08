package com.ragapp

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext

/** Tells JS the moment a voice really starts sounding (Phase 0 Time-to-First-Audio). Wall-clock ms, same clock as Date.now(). */
fun emitTtsAudioStart(ctx: ReactContext, engine: String) {
  try {
    if (!ctx.hasActiveReactInstance()) return
    ctx.emitDeviceEvent("TtsAudioStart", Arguments.createMap().apply {
      putDouble("at", System.currentTimeMillis().toDouble())
      putString("engine", engine)
    })
  } catch (_: Exception) {}
}
