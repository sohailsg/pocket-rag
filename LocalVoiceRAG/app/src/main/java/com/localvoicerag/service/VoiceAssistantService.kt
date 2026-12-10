package com.localvoicerag.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Debug
import android.os.IBinder
import android.util.Log
import com.localvoicerag.BuildConfig
import com.localvoicerag.LocalVoiceRagApp
import com.localvoicerag.MainActivity
import com.localvoicerag.R
import com.localvoicerag.core.audio.AudioFocusController
import com.localvoicerag.core.audio.MicCaptureEngine
import com.localvoicerag.core.audio.VoiceRoute
import com.localvoicerag.core.audio.playChime
import com.localvoicerag.core.llm.PromptBuilder
import com.localvoicerag.core.models.ModelManifest
import com.localvoicerag.core.speech.BargeInDetector
import com.localvoicerag.core.speech.StreamingSttEngine
import com.localvoicerag.core.speech.StreamingTtsEngine
import com.localvoicerag.core.speech.SttEvent
import com.localvoicerag.core.speech.WakePhrase
import com.localvoicerag.core.speech.WakeWordEngine
import com.localvoicerag.core.speech.speakableChunks
import com.localvoicerag.memoryStats
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import kotlin.math.abs

/**
 * Always-on assistant: IDLE_WAKE_WORD -> LISTENING_STT -> THINKING_RAG -> SPEAKING_TTS -> a 5 s follow-up window,
 * then back to IDLE_WAKE_WORD. All state changes happen on one thread, so there are no races between mic frames and
 * the reply being produced.
 */
class VoiceAssistantService : Service() {
    private val thread = Executors.newSingleThreadExecutor { Thread(it, "assistant") }.asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + thread)
    private val mic = MicCaptureEngine()
    private lateinit var focus: AudioFocusController
    private lateinit var route: VoiceRoute
    private val app get() = application as LocalVoiceRagApp

    private var wake: WakeWordEngine? = null
    private var stt: StreamingSttEngine? = null
    private var tts: StreamingTtsEngine? = null
    private var bargeIn: BargeInDetector? = null
    private var voiceLoad: Deferred<StreamingTtsEngine>? = null
    private var idleUnload: Job? = null
    /** Audio held while the speech engines reload after a wake word; null when nothing is loading. */
    private var held: MutableList<ShortArray>? = null

    private var pipeline: Job? = null
    private var turn: Job? = null
    private var phase = AssistantPhase.OFF
    private var listenDeadline = 0L
    private val preRoll = ArrayDeque<ShortArray>()
    private var frameCount = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        focus = AudioFocusController(this)
        route = VoiceRoute(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_INJECT -> if (BuildConfig.DEBUG) {
                intent.getStringExtra(EXTRA_WAV)?.let { inject(File(it)) }
            }
            else -> start()
        }
        // A microphone service may not be restarted from the background, so the system must not try.
        return START_NOT_STICKY
    }

    private fun start() {
        try {
            startForeground(NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } catch (e: SecurityException) {
            fail("Microphone permission is needed")
            return
        }
        if (pipeline != null) return
        setPhase(AssistantPhase.STARTING)
        pipeline = scope.launch {
            try {
                val models = app.models
                models.check()
                val missing = listOf(ModelManifest.KWS, ModelManifest.STT, ModelManifest.VAD, ModelManifest.TTS, ModelManifest.LLM)
                    .filterNot(models::isReady)
                check(missing.isEmpty()) { "Models missing: ${missing.joinToString()}. Download them first." }

                wake = WakeWordEngine(models.getModelPath(ModelManifest.KWS), app.wakePhrase)
                loadListener()
                tts = loadVoice().await()

                mic.start(scope) { message -> scope.launch { fail(message) } }
                goIdle()
                Log.i(TAG, "ready, say \"${app.wakePhrase}\"  rss=${memoryStats().rssMb} MB")
                mic.frames.collect(::onFrame)
            } catch (e: IllegalStateException) {
                fail(e.message ?: "Could not start")
            } catch (e: IllegalArgumentException) {
                fail(e.message ?: "Could not start")
            }
        }
    }

    /** Loads speech-to-text and the barge-in detector, if they are not loaded. */
    private suspend fun loadListener() {
        if (stt != null) return
        val vad = app.models.getModelPath(ModelManifest.VAD)
        val (recognizer, detector) = withContext(Dispatchers.Default) {
            StreamingSttEngine(app.models.getModelPath(ModelManifest.STT), vad) to BargeInDetector(vad)
        }
        stt = recognizer
        bargeIn = detector
    }

    /** Starts loading the voice, or returns the load already started. */
    private fun loadVoice(): Deferred<StreamingTtsEngine> = voiceLoad
        ?: scope.async(Dispatchers.Default) { StreamingTtsEngine(app.models.getModelPath(ModelManifest.TTS)) }
            .also { voiceLoad = it }

    private fun scheduleIdleUnload() {
        idleUnload?.cancel()
        idleUnload = scope.launch {
            delay(IDLE_UNLOAD_MS)
            // Once started it runs to the end, even if the wake word arrives meanwhile; that then reloads.
            withContext(NonCancellable) { unloadForIdle() }
        }
    }

    /** Leaves only the wake word spotter in memory. */
    private suspend fun unloadForIdle() {
        val before = memoryStats()
        // Detach everything before the first suspension, so a wake word sees "not loaded" and reloads.
        val voice = voiceLoad
        stt?.close()
        bargeIn?.close()
        stt = null
        bargeIn = null
        tts = null
        voiceLoad = null
        turn?.join()
        voice?.await()?.close()
        app.llm.unload()
        app.rag.release()
        Runtime.getRuntime().gc()
        app.llm.trimNativeMemory()
        delay(2_000) // let the collector finish before measuring
        val after = memoryStats()
        Log.i(
            TAG,
            "IDLE UNLOAD after ${IDLE_UNLOAD_MS / 1000} s: rss ${before.rssMb} -> ${after.rssMb} MB, " +
                "own memory ${before.anonMb} -> ${after.anonMb} MB, pss ${Debug.getPss() / 1024} MB",
        )
    }

    private fun onFrame(frame: ShortArray) {
        preRoll.addLast(frame)
        if (preRoll.size > PRE_ROLL_FRAMES) preRoll.removeFirst()
        if (++frameCount % 5 == 0) {
            val peak = frame.maxOf { abs(it.toInt()) } / 32768f
            AssistantStore.state.update { it.copy(micLevel = peak) }
        }
        when (phase) {
            AssistantPhase.IDLE_WAKE_WORD -> if (wake!!.accept(frame)) onWake()
            AssistantPhase.LISTENING_STT -> {
                held?.let {
                    it.add(frame) // still reloading; transcribed as soon as the recognizer is ready
                    return
                }
                stt!!.accept(frame).forEach(::onSttEvent)
                if (phase == AssistantPhase.LISTENING_STT && !stt!!.isSpeaking && System.currentTimeMillis() > listenDeadline) {
                    Log.i(TAG, "no speech, back to waiting for the wake word")
                    goIdle()
                }
            }
            AssistantPhase.THINKING_RAG -> if (wake!!.accept(frame)) interrupt("wake word")
            AssistantPhase.SPEAKING_TTS -> {
                val talking = bargeIn!!.accept(frame)
                val called = wake!!.accept(frame)
                if (talking || called) interrupt(if (called) "wake word" else "speech")
            }
            AssistantPhase.OFF, AssistantPhase.STARTING -> Unit
        }
    }

    private fun onWake() {
        Log.i(TAG, "WAKE WORD heard")
        idleUnload?.cancel()
        focus.acquire()
        route.enter()
        scope.launch { playChime(mic.audioSessionId) }
        // Load the models now, while the user is still speaking.
        app.appScope.launch {
            try {
                if (app.models.isReady(ModelManifest.KNOWLEDGE)) app.rag.retrieve("warm up", 1)
                app.llm.load()
            } catch (e: Exception) {
                Log.e(TAG, "model load failed", e)
            }
        }
        AssistantStore.state.update { AssistantUiState(phase = it.phase) }
        if (stt != null) {
            listen(WAKE_TIMEOUT_MS, replayFrames = WAKE_REPLAY_FRAMES)
        } else {
            reloadThenListen()
        }
    }

    /** After an idle unload: keep recording while the engines load, then transcribe everything recorded. */
    private fun reloadThenListen() {
        val audio = preRoll.takeLast(WAKE_REPLAY_FRAMES).toMutableList()
        held = audio
        setPhase(AssistantPhase.LISTENING_STT)
        scope.launch {
            try {
                val start = System.currentTimeMillis()
                loadVoice()
                loadListener()
                Log.i(TAG, "speech engines reloaded in ${System.currentTimeMillis() - start} ms, ${audio.size * 20} ms of audio held")
                stt!!.begin()
                listenDeadline = System.currentTimeMillis() + WAKE_TIMEOUT_MS
                held = null
                audio.forEach { frame -> stt?.accept(frame)?.forEach(::onSttEvent) }
            } catch (e: IllegalStateException) {
                fail(e.message ?: "Could not reload the speech models")
            }
        }
    }

    /** @param replayFrames recent audio to transcribe too, so words spoken before the switch are not lost */
    private fun listen(timeoutMs: Long, replayFrames: Int = 0) {
        val engine = stt!!
        engine.begin()
        setPhase(AssistantPhase.LISTENING_STT)
        listenDeadline = System.currentTimeMillis() + timeoutMs
        preRoll.takeLast(replayFrames).forEach { engine.accept(it) }
    }

    private fun onSttEvent(event: SttEvent) {
        if (phase != AssistantPhase.LISTENING_STT) return
        when (event) {
            SttEvent.SpeechStarted -> Log.i(TAG, "speech started")
            is SttEvent.Partial -> {
                Log.d(TAG, "partial: ${event.text}")
                AssistantStore.state.update { it.copy(transcript = event.text, reply = "", error = null) }
            }
            is SttEvent.Final -> {
                val question = WakePhrase.stripFrom(event.text, app.wakePhrase)
                if (question.length < 3) {
                    // Only the tail of the wake phrase, or noise. Keep waiting for the question.
                    stt!!.begin()
                    return
                }
                val speechEnd = stt!!.lastSpeechAt
                Log.i(TAG, "FINAL TRANSCRIPT: $question")
                AssistantStore.state.update { it.copy(transcript = question, timings = Timings(sttMs = System.currentTimeMillis() - speechEnd)) }
                setPhase(AssistantPhase.THINKING_RAG)
                wake!!.accept(ShortArray(320))
                turn = scope.launch { answer(question, speechEnd) }
            }
        }
    }

    private suspend fun answer(question: String, speechEnd: Long) {
        try {
            val ragStart = System.currentTimeMillis()
            val chunks = if (app.models.isReady(ModelManifest.KNOWLEDGE) && app.models.isReady(ModelManifest.EMBEDDER)) {
                app.rag.retrieve(question)
            } else {
                emptyList()
            }
            val ragMs = System.currentTimeMillis() - ragStart
            updateTimings { it.copy(ragMs = ragMs) }
            Log.i(TAG, "retrieved ${chunks.size} chunks in $ragMs ms: ${chunks.joinToString { "${it.source} %.2f".format(it.score) }}")

            val llmStart = System.currentTimeMillis()
            var first = true
            val reply = StringBuilder()
            val sentences = app.llm.generate(PromptBuilder.build(question, chunks.map { it.content }))
                .onEach { token ->
                    if (first) {
                        first = false
                        updateTimings { it.copy(ttftMs = System.currentTimeMillis() - llmStart) }
                    }
                    reply.append(token)
                    AssistantStore.state.update { it.copy(reply = reply.toString().trimStart()) }
                }
                .speakableChunks()
            val voice = loadVoice().await()
            tts = voice
            voice.speak(sentences, mic.audioSessionId) {
                val ttfa = System.currentTimeMillis() - speechEnd
                scope.launch {
                    if (phase == AssistantPhase.THINKING_RAG) {
                        bargeIn!!.reset()
                        setPhase(AssistantPhase.SPEAKING_TTS)
                        updateTimings { it.copy(ttfaMs = ttfa) }
                        Log.i(TAG, "first audio; generation still running=${reply.length} chars so far")
                    }
                }
            }
            val t = AssistantStore.state.value.timings
            Log.i(TAG, "REPLY: ${reply.toString().trim()}")
            Log.i(TAG, "TURN stt=${t.sttMs} rag=${t.ragMs} ttft=${t.ttftMs} ttfa=${t.ttfaMs} ms  rss=${memoryStats().rssMb} peak=${memoryStats().peakMb} MB")
            listen(FOLLOW_UP_MS)
        } catch (e: CancellationException) {
            throw e // barge-in
        } catch (e: Exception) {
            Log.e(TAG, "turn failed", e)
            AssistantStore.state.update { it.copy(error = e.message) }
            goIdle()
        }
    }

    /** Barge-in: stop the model and the speaker at once and listen to the user. */
    private fun interrupt(reason: String) {
        Log.i(TAG, "BARGE-IN ($reason)")
        app.llm.cancel()
        tts?.interrupt()
        turn?.cancel()
        listen(FOLLOW_UP_MS, replayFrames = BARGE_IN_REPLAY_FRAMES)
    }

    private fun goIdle() {
        route.exit()
        focus.release()
        setPhase(AssistantPhase.IDLE_WAKE_WORD)
        scheduleIdleUnload()
    }

    private fun setPhase(next: AssistantPhase) {
        phase = next
        Log.i(TAG, "state -> $next")
        AssistantStore.state.update { it.copy(phase = next, error = if (next == AssistantPhase.STARTING) null else it.error) }
    }

    private fun updateTimings(change: (Timings) -> Timings) =
        AssistantStore.state.update { it.copy(timings = change(it.timings)) }

    private fun fail(message: String) {
        Log.e(TAG, message)
        AssistantStore.state.update { it.copy(error = message) }
        stopSelf()
    }

    /** Debug builds: play a 16 kHz mono 16-bit WAV into the pipeline as if it came from the microphone. */
    private fun inject(file: File) {
        if (!file.isFile) {
            Log.e(TAG, "no such file: $file")
            return
        }
        val bytes = file.readBytes()
        val data = ByteBuffer.wrap(bytes, 44, bytes.size - 44).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        val pcm = ShortArray(data.remaining()).also { data.get(it) }
        Log.i(TAG, "injecting ${pcm.size / 16} ms from ${file.name}")
        mic.inject(pcm + ShortArray(16_000))
    }

    private fun notification(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Voice assistant", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, intent(this, ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_mic)
            .setContentTitle("Listening for \"${app.wakePhrase}\"")
            .setContentText("Everything stays on this phone")
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
            .build()
    }

    override fun onDestroy() {
        app.llm.cancel()
        tts?.interrupt()
        route.exit()
        focus.release()
        AssistantStore.state.update { it.copy(phase = AssistantPhase.OFF, micLevel = 0f) }
        // Native engines are released on their own thread, after the coroutines that use them have stopped.
        scope.launch {
            withContext(NonCancellable) {
                idleUnload?.cancelAndJoin()
                turn?.cancelAndJoin()
                pipeline?.cancelAndJoin()
                mic.stop()
                wake?.close()
                stt?.close()
                bargeIn?.close()
                voiceLoad?.await()?.close()
                app.llm.unload()
            }
            scope.cancel()
            thread.close()
        }
        super.onDestroy()
    }

    companion object {
        private const val TAG = "VoiceAssistant"
        private const val CHANNEL_ID = "assistant"
        private const val NOTIFICATION_ID = 1
        private const val WAKE_TIMEOUT_MS = 8_000L
        private const val FOLLOW_UP_MS = 5_000L
        private const val IDLE_UNLOAD_MS = 3 * 60_000L
        private const val PRE_ROLL_FRAMES = 45 // 900 ms
        // The spotter fires up to 0.8 s after the phrase ends, so a question that follows without a pause has
        // already started. The replay therefore also contains the tail of the phrase, which is stripped from the text.
        private const val WAKE_REPLAY_FRAMES = 45
        private const val BARGE_IN_REPLAY_FRAMES = 25 // 500 ms

        const val ACTION_START = "com.localvoicerag.START"
        const val ACTION_STOP = "com.localvoicerag.STOP"
        const val ACTION_INJECT = "com.localvoicerag.INJECT"
        const val EXTRA_WAV = "wav"

        fun intent(context: Context, action: String) = Intent(context, VoiceAssistantService::class.java).setAction(action)
    }
}
