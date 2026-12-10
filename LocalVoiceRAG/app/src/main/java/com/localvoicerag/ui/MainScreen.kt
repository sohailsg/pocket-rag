package com.localvoicerag.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.localvoicerag.core.models.DownloadState
import com.localvoicerag.memoryStats
import com.localvoicerag.service.AssistantPhase
import com.localvoicerag.service.AssistantStore
import kotlinx.coroutines.delay

@Composable
fun MainScreen(lab: LabController, micDenied: Boolean, onToggleMic: (Boolean) -> Unit, onOpenSettings: () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()) {
        Scaffold { insets ->
            Column(
                Modifier.fillMaxSize().padding(insets).verticalScroll(rememberScrollState()).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                AssistantCard(lab, micDenied, onToggleMic, onOpenSettings)
                MemoryCard()
                ModelsCard(lab)
                TestCard(lab)
            }
        }
    }
}

@Composable
private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            content()
        }
    }
}

@Composable
private fun AssistantCard(lab: LabController, micDenied: Boolean, onToggleMic: (Boolean) -> Unit, onOpenSettings: () -> Unit) {
    val s by AssistantStore.state.collectAsStateWithLifecycle()
    val on = s.phase != AssistantPhase.OFF
    var phrase by rememberSaveable { mutableStateOf(lab.app.wakePhrase) }
    Section("LocalVoiceRAG") {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            AssistChip(onClick = {}, label = { Text(s.phase.badge) })
            Button(onClick = {
                if (!on) lab.app.wakePhrase = phrase
                onToggleMic(!on)
            }) { Text(if (on) "Turn mic off" else "Turn mic on") }
        }
        if (on) LinearProgressIndicator(progress = { s.micLevel.coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(
            value = phrase, onValueChange = { phrase = it }, enabled = !on, singleLine = true,
            label = { Text("Wake phrase") }, modifier = Modifier.fillMaxWidth(),
        )
        if (micDenied) {
            Text("The microphone permission was denied.", color = MaterialTheme.colorScheme.error)
            OutlinedButton(onClick = onOpenSettings) { Text("Open settings") }
        }
        s.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Text("You", style = MaterialTheme.typography.labelMedium)
        Text(s.transcript.ifEmpty { "Say \"${lab.app.wakePhrase}\" and ask a question." })
        Text("Assistant", style = MaterialTheme.typography.labelMedium)
        Text(s.reply.ifEmpty { "-" })
        val t = s.timings
        fun ms(v: Long?) = v?.let { "$it ms" } ?: "-"
        Text(
            "STT ${ms(t.sttMs)}  ·  RAG ${ms(t.ragMs)}  ·  TTFT ${ms(t.ttftMs)}  ·  TTFA ${ms(t.ttfaMs)}",
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

@Composable
private fun MemoryCard() {
    val stats by produceState(initialValue = remember { memoryStats() }) {
        while (true) {
            delay(1000)
            value = memoryStats()
        }
    }
    Section("Memory") {
        Text("RSS ${stats.rssMb} MB  ·  peak ${stats.peakMb} MB  ·  native heap ${stats.nativeHeapMb} MB")
        LinearProgressIndicator(progress = { (stats.rssMb / 2200f).coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth())
        Text("Budget: 2200 MB", style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun ModelsCard(lab: LabController) {
    val snapshot by lab.app.models.snapshot.collectAsStateWithLifecycle()
    val download by lab.app.models.downloadState.collectAsStateWithLifecycle()
    val busy = download is DownloadState.Downloading || download is DownloadState.Extracting
    Section("Download / Check Models") {
        snapshot.assets.forEach { a ->
            val status = when {
                a.ready -> "Ready · ${size(a.bytesOnDisk)}"
                a.downloadable -> "Missing"
                else -> "Missing (push with adb)"
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(a.title, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                Text(
                    status, style = MaterialTheme.typography.bodySmall,
                    color = if (a.ready) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error,
                )
            }
        }
        Text("On disk: ${size(snapshot.totalBytes)}" + if (snapshot.allReady) "  ·  All models ready" else "")
        when (val d = download) {
            is DownloadState.Downloading -> {
                Text("Downloading ${d.title}: ${size(d.doneBytes)} of ${size(d.totalBytes)}")
                LinearProgressIndicator(
                    progress = { if (d.totalBytes > 0) d.doneBytes.toFloat() / d.totalBytes else 0f },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            is DownloadState.Extracting -> Text("Unpacking ${d.title}...")
            is DownloadState.Failed -> Text(d.message, color = MaterialTheme.colorScheme.error)
            else -> Unit
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (busy) {
                OutlinedButton(onClick = lab::cancelDownload) { Text("Cancel download") }
            } else {
                Button(onClick = lab::download, enabled = snapshot.assets.any { !it.ready && it.downloadable }) { Text("Download") }
                OutlinedButton(onClick = lab::checkModels) { Text("Check") }
            }
        }
    }
}

@Composable
private fun TestCard(lab: LabController) {
    val state by lab.state.collectAsStateWithLifecycle()
    var question by rememberSaveable { mutableStateOf("How long is the warranty?") }
    Section("Test without voice") {
        OutlinedTextField(value = question, onValueChange = { question = it }, modifier = Modifier.fillMaxWidth(), label = { Text("Question") })
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { lab.testRag(question) }, enabled = !state.running) { Text("Test RAG") }
            Button(onClick = { lab.testLlm(question) }, enabled = !state.running) { Text("Test LLM") }
            OutlinedButton(onClick = lab::cancelLlm, enabled = state.running) { Text("Cancel") }
        }
        if (state.output.isNotEmpty()) Text(state.output, style = MaterialTheme.typography.bodySmall)
    }
}

private fun size(bytes: Long) = when {
    bytes >= 1_000_000_000 -> "%.2f GB".format(bytes / 1e9)
    bytes >= 1_000_000 -> "%.0f MB".format(bytes / 1e6)
    else -> "${bytes / 1000} KB"
}
