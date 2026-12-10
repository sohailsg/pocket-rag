package com.localvoicerag.core.audio

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.util.Log

/**
 * Puts the phone in communication mode for the length of a turn, which switches on the hardware echo canceler.
 * That mode plays through the earpiece by default, so the loudspeaker is selected unless a headset is connected.
 */
class VoiceRoute(context: Context) {
    private val audioManager = context.getSystemService(AudioManager::class.java)
    private var active = false

    fun enter() {
        if (active) return
        active = true
        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
        val devices = audioManager.availableCommunicationDevices
        val target = devices.firstOrNull { it.type in HEADSETS }
            ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
        val routed = target != null && audioManager.setCommunicationDevice(target)
        Log.i(TAG, "communication mode on, output type=${target?.type} routed=$routed")
    }

    fun exit() {
        if (!active) return
        active = false
        audioManager.clearCommunicationDevice()
        audioManager.mode = AudioManager.MODE_NORMAL
        Log.i(TAG, "communication mode off")
    }

    private companion object {
        const val TAG = "VoiceRoute"
        val HEADSETS = setOf(
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
        )
    }
}
