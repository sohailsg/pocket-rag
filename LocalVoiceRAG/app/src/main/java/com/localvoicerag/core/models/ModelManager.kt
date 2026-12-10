package com.localvoicerag.core.models

import android.content.Context
import android.os.Environment
import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.coroutines.executeAsync
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

sealed class DownloadState {
    data object Idle : DownloadState()
    data class Downloading(val title: String, val doneBytes: Long, val totalBytes: Long) : DownloadState()
    data class Extracting(val title: String) : DownloadState()
    data class Failed(val message: String) : DownloadState()
    data object Completed : DownloadState()
}

data class AssetStatus(val id: String, val title: String, val ready: Boolean, val bytesOnDisk: Long, val downloadable: Boolean)

data class ModelsSnapshot(val assets: List<AssetStatus> = emptyList(), val totalBytes: Long = 0) {
    val allReady: Boolean get() = assets.isNotEmpty() && assets.all { it.ready }
}

class ModelManager(private val context: Context, val manifest: ModelManifest = ModelManifest.DEFAULT) {
    val modelsDir = File(context.filesDir, "models").apply { mkdirs() }

    private val _downloadState = MutableStateFlow<DownloadState>(DownloadState.Idle)
    val downloadState: StateFlow<DownloadState> = _downloadState.asStateFlow()

    private val _snapshot = MutableStateFlow(ModelsSnapshot())
    val snapshot: StateFlow<ModelsSnapshot> = _snapshot.asStateFlow()

    private val lock = Mutex()
    private val http = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    fun areAllModelsReady(): Boolean = manifest.assets.all(::isReady)

    fun isReady(id: String): Boolean = isReady(manifest.asset(id))

    /** The file or folder for an asset. It may not exist yet; check [isReady]. */
    fun getModelPath(id: String): File = File(modelsDir, manifest.asset(id).path)

    /** All required files exist, and those with a known size have it (so a half-copied model is not "ready"). */
    private fun isReady(asset: ModelAsset) = asset.required.all { path ->
        val file = File(modelsDir, path)
        val expected = asset.files.firstOrNull { it.path == path }?.bytes
        file.isFile && if (expected != null) file.length() == expected else file.length() > 0
    }

    /** Picks up adb-pushed files, then refreshes per-asset status and disk usage. */
    suspend fun check() = withContext(Dispatchers.IO) {
        lock.withLock {
            importOverrides()
            refresh()
        }
    }

    private fun refresh() {
        val statuses = manifest.assets.map { a ->
            val root = File(modelsDir, a.path)
            val size = if (root.exists()) root.walkTopDown().filter { it.isFile }.sumOf { it.length() } else 0L
            AssetStatus(a.id, a.title, isReady(a), size, a.downloadable)
        }
        _snapshot.value = ModelsSnapshot(statuses, modelsDir.walkTopDown().filter { it.isFile }.sumOf { it.length() })
    }

    /**
     * Copies files pushed with adb into filesDir/models. Looked at, in order:
     *  - /sdcard/Android/data/com.localvoicerag/files/models/<same relative path>   (needs no permission)
     *  - /sdcard/Download/knowledge.db                                              (debug build with all-files access)
     * A pushed file replaces the installed one when its size differs or it is newer.
     */
    private fun importOverrides() {
        context.getExternalFilesDir(null)?.let { File(it, "models") }?.takeIf { it.isDirectory }?.let { root ->
            root.walkTopDown().filter { it.isFile && !it.name.endsWith(".tmp") }.forEach { source ->
                importFile(source, File(modelsDir, source.relativeTo(root).path))
            }
        }
        @Suppress("DEPRECATION")
        val downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        importFile(File(downloads, "knowledge.db"), File(modelsDir, "knowledge.db"))
    }

    private fun importFile(source: File, target: File) {
        if (!source.isFile || !source.canRead()) return
        if (target.isFile && target.length() == source.length() && target.lastModified() >= source.lastModified()) return
        try {
            target.parentFile?.mkdirs()
            val tmp = File(target.path + ".tmp")
            source.copyTo(tmp, overwrite = true)
            rename(tmp, target)
            Log.i(TAG, "imported ${source.path} -> ${target.name}")
        } catch (e: IOException) {
            // Without all-files access, /sdcard/Download is visible but not readable.
            Log.w(TAG, "cannot import ${source.path}: ${e.message}")
        }
    }

    /** Downloads every missing asset that has a URL. Safe to cancel; partial files are removed. */
    suspend fun downloadMissing() = withContext(Dispatchers.IO) {
        lock.withLock {
            importOverrides()
            val missing = manifest.assets.filter { it.downloadable && !isReady(it) }
            val total = missing.sumOf { it.downloadBytes }
            var done = 0L
            try {
                val needed = total + EXTRA_SPACE
                if (missing.isNotEmpty() && modelsDir.usableSpace < needed) {
                    throw IOException("Not enough storage: need ${needed / 1_000_000} MB free")
                }
                for (asset in missing) {
                    for (file in asset.files) {
                        val target = File(modelsDir, file.path)
                        if (!(target.isFile && target.length() == file.bytes)) {
                            fetchWithRetry(file.url, target, file.bytes, file.sha256) { n ->
                                _downloadState.value = DownloadState.Downloading(asset.title, done + n, total)
                            }
                        }
                        done += file.bytes
                    }
                    asset.archive?.let { archive ->
                        val packed = File(modelsDir, "${asset.id}.tar.bz2")
                        fetchWithRetry(archive.url, packed, archive.bytes, archive.sha256) { n ->
                            _downloadState.value = DownloadState.Downloading(asset.title, done + n, total)
                        }
                        done += archive.bytes
                        _downloadState.value = DownloadState.Extracting(asset.title)
                        extract(packed, File(modelsDir, asset.path), archive.pick)
                        packed.delete()
                    }
                    refresh()
                }
                _downloadState.value = DownloadState.Completed
            } catch (e: IOException) {
                Log.e(TAG, "download failed", e)
                _downloadState.value = DownloadState.Failed(e.message ?: "Download failed")
            } catch (e: kotlinx.coroutines.CancellationException) {
                _downloadState.value = DownloadState.Idle
                throw e
            } finally {
                refresh()
            }
        }
    }

    private suspend fun fetchWithRetry(url: String, target: File, bytes: Long, sha256: String, progress: (Long) -> Unit) {
        var attempt = 1
        while (true) {
            try {
                return fetch(url, target, bytes, sha256, progress)
            } catch (e: IOException) {
                if (attempt == ATTEMPTS) throw e
                Log.w(TAG, "attempt $attempt for ${target.name} failed: ${e.message}")
                delay(2000L * attempt++)
            }
        }
    }

    /** Streams to "<target>.tmp", checks size and SHA-256, then renames onto [target]. */
    private suspend fun fetch(url: String, target: File, bytes: Long, sha256: String, progress: (Long) -> Unit) {
        target.parentFile?.mkdirs()
        val tmp = File(target.path + ".tmp")
        try {
            val digest = MessageDigest.getInstance("SHA-256")
            var received = 0L
            http.newCall(Request.Builder().url(url).build()).executeAsync().use { response ->
                if (!response.isSuccessful) throw IOException("HTTP ${response.code} for ${target.name}")
                response.body.byteStream().use { input ->
                    tmp.outputStream().use { output ->
                        val buffer = ByteArray(256 * 1024)
                        var reported = 0L
                        while (true) {
                            currentCoroutineContext().ensureActive()
                            val n = input.read(buffer)
                            if (n < 0) break
                            output.write(buffer, 0, n)
                            digest.update(buffer, 0, n)
                            received += n
                            if (received - reported > 1_000_000) {
                                reported = received
                                progress(received)
                            }
                        }
                    }
                }
            }
            if (received != bytes) throw IOException("${target.name}: got $received bytes, expected $bytes")
            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            if (actual != sha256) throw IOException("${target.name}: checksum does not match")
            rename(tmp, target)
        } finally {
            tmp.delete()
        }
    }

    /** Unpacks into "<dir>.tmp" and renames it into place, so a half-extracted bundle never looks ready. */
    private suspend fun extract(archive: File, dir: File, pick: Map<String, String>?) {
        val tmp = File(dir.path + ".tmp")
        tmp.deleteRecursively()
        tmp.mkdirs()
        try {
            TarArchiveInputStream(BZip2CompressorInputStream(archive.inputStream().buffered())).use { tar ->
                while (true) {
                    currentCoroutineContext().ensureActive()
                    val entry = tar.nextEntry ?: break
                    if (!entry.isFile) continue
                    val inner = entry.name.substringAfter('/')
                    val name = if (pick == null) inner else pick[inner] ?: continue
                    val out = File(tmp, name)
                    if (!out.canonicalPath.startsWith(tmp.canonicalPath + File.separator)) {
                        throw IOException("Unsafe path in archive: ${entry.name}")
                    }
                    out.parentFile?.mkdirs()
                    out.outputStream().use { tar.copyTo(it) }
                }
            }
            dir.deleteRecursively()
            rename(tmp, dir)
        } finally {
            tmp.deleteRecursively()
        }
    }

    private fun rename(from: File, to: File) {
        if (!from.renameTo(to)) throw IOException("Could not move ${from.name} into place")
    }

    private companion object {
        const val TAG = "ModelManager"
        const val ATTEMPTS = 3
        const val EXTRA_SPACE = 100_000_000L // room for unpacking
    }
}
