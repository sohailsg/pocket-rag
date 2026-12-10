package com.localvoicerag

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.localvoicerag.service.VoiceAssistantService
import com.localvoicerag.ui.LabController
import com.localvoicerag.ui.MainScreen

class MainActivity : ComponentActivity() {
    private val app get() = application as LocalVoiceRagApp
    private val lab by lazy { LabController.get(app) }
    private var micDenied by mutableStateOf(false)
    private var startWhenGranted = false

    private val permissionRequest = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        micDenied = !granted(Manifest.permission.RECORD_AUDIO)
        if (!micDenied && startWhenGranted) startAssistant()
        startWhenGranted = false
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MainScreen(
                lab = lab,
                micDenied = micDenied,
                onToggleMic = { on -> if (on) requestStart() else startService(VoiceAssistantService.intent(this, VoiceAssistantService.ACTION_STOP)) },
                onOpenSettings = {
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
                },
            )
        }
        if (savedInstanceState == null) {
            val wanted = missingPermissions()
            if (wanted.isNotEmpty()) permissionRequest.launch(wanted)
            handleDebugCommand(intent)
        }
    }

    override fun onResume() {
        super.onResume()
        micDenied = micDenied && !granted(Manifest.permission.RECORD_AUDIO)
        lab.checkModels() // picks up files pushed with adb while the app was in the background
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleDebugCommand(intent)
    }

    private fun granted(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun missingPermissions(): Array<String> = buildList {
        add(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
    }.filterNot(::granted).toTypedArray()

    private fun requestStart() {
        if (granted(Manifest.permission.RECORD_AUDIO)) {
            startAssistant()
        } else {
            startWhenGranted = true
            permissionRequest.launch(missingPermissions())
        }
    }

    private fun startAssistant() {
        startForegroundService(VoiceAssistantService.intent(this, VoiceAssistantService.ACTION_START))
    }

    /** Debug builds only: `adb shell am start -n com.localvoicerag/.MainActivity --es cmd rag --es arg "question"` */
    private fun handleDebugCommand(intent: Intent) {
        if (!BuildConfig.DEBUG) return
        val arg = intent.getStringExtra("arg")
        when (intent.getStringExtra("cmd")) {
            "download" -> lab.download()
            "check" -> lab.checkModels()
            "rag" -> lab.testRag(arg ?: return)
            "llm" -> lab.testLlm(arg ?: return)
            "cancel" -> lab.cancelLlm()
            "start" -> requestStart()
            "stop" -> startService(VoiceAssistantService.intent(this, VoiceAssistantService.ACTION_STOP))
            "inject" -> startService(
                VoiceAssistantService.intent(this, VoiceAssistantService.ACTION_INJECT)
                    .putExtra(VoiceAssistantService.EXTRA_WAV, arg ?: return),
            )
        }
    }
}
