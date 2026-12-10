package com.localvoicerag.core.rag

import android.database.sqlite.SQLiteDatabase
import android.util.Log
import androidx.sqlite.SQLiteConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import com.localvoicerag.core.models.ModelManager
import com.localvoicerag.core.models.ModelManifest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

data class RetrievedChunk(val id: Long, val source: String, val content: String, val score: Float)

/**
 * Finds the chunks of knowledge.db closest to a question. Search uses the sqlite-vec extension; if that cannot be
 * loaded it falls back to a dot-product scan over vectors cached in memory (fine below about 10,000 chunks).
 */
class RagEngine(private val models: ModelManager) : AutoCloseable {
    private val lock = Mutex()
    private var embedder: MiniLmEmbedder? = null
    private var connection: SQLiteConnection? = null
    private var cache: Pair<LongArray, FloatArray>? = null
    private var openedStamp = ""
    private var vecAvailable = true

    suspend fun retrieve(query: String, topK: Int = 3): List<RetrievedChunk> = withContext(Dispatchers.Default) {
        lock.withLock {
            val database = models.getModelPath(ModelManifest.KNOWLEDGE)
            check(database.isFile) { "knowledge.db is missing" }
            val model = embedder ?: MiniLmEmbedder(
                File(models.getModelPath(ModelManifest.EMBEDDER), "all-MiniLM-L6-v2-int8.onnx"),
                File(models.getModelPath(ModelManifest.EMBEDDER), "vocab.txt"),
            ).also { embedder = it }
            val stamp = "${database.length()}:${database.lastModified()}"
            if (stamp != openedStamp) { // a new knowledge.db was pushed
                closeDatabase()
                openedStamp = stamp
            }
            val vector = model.embed(query)
            if (vecAvailable) {
                try {
                    return@withLock searchWithSqliteVec(database, vector, topK)
                } catch (e: Exception) {
                    Log.w(TAG, "sqlite-vec unavailable, scanning in Kotlin: ${e.message}")
                    vecAvailable = false
                } catch (e: LinkageError) {
                    Log.w(TAG, "sqlite-vec unavailable, scanning in Kotlin: ${e.message}")
                    vecAvailable = false
                }
            }
            scan(database, vector, topK)
        }
    }

    private fun searchWithSqliteVec(database: File, vector: FloatArray, topK: Int): List<RetrievedChunk> {
        val db = connection ?: BundledSQLiteDriver()
            .apply { addExtension("libsqlite_vec.so", "sqlite3_vec_init") }
            .open(database.path)
            .also { connection = it }
        val blob = ByteBuffer.allocate(vector.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        blob.asFloatBuffer().put(vector)
        val statement = db.prepare(
            "SELECT id, source, content, 1.0 - vec_distance_cosine(embedding, ?) AS score FROM chunks ORDER BY score DESC LIMIT ?",
        )
        try {
            statement.bindBlob(1, blob.array())
            statement.bindInt(2, topK)
            return buildList {
                while (statement.step()) {
                    add(RetrievedChunk(statement.getLong(0), statement.getText(1), statement.getText(2), statement.getDouble(3).toFloat()))
                }
            }
        } finally {
            statement.close()
        }
    }

    private fun scan(database: File, vector: FloatArray, topK: Int): List<RetrievedChunk> {
        SQLiteDatabase.openDatabase(database.path, null, SQLiteDatabase.OPEN_READONLY).use { db ->
            val (ids, matrix) = cache ?: load(db).also { cache = it }
            val dim = vector.size
            val scores = FloatArray(ids.size) { row ->
                var sum = 0f
                val base = row * dim
                for (d in 0 until dim) sum += matrix[base + d] * vector[d]
                sum
            }
            return scores.indices.sortedByDescending { scores[it] }.take(topK).mapNotNull { row ->
                db.rawQuery("SELECT source, content FROM chunks WHERE id = ?", arrayOf(ids[row].toString())).use { c ->
                    if (c.moveToFirst()) RetrievedChunk(ids[row], c.getString(0), c.getString(1), scores[row]) else null
                }
            }
        }
    }

    private fun load(db: SQLiteDatabase): Pair<LongArray, FloatArray> {
        val dim = MiniLmEmbedder.DIMENSIONS
        db.rawQuery("SELECT id, embedding FROM chunks", null).use { c ->
            val ids = LongArray(c.count)
            val matrix = FloatArray(c.count * dim)
            var row = 0
            while (c.moveToNext()) {
                ids[row] = c.getLong(0)
                ByteBuffer.wrap(c.getBlob(1)).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(matrix, row * dim, dim)
                row++
            }
            return ids to matrix
        }
    }

    private fun closeDatabase() {
        connection?.close()
        connection = null
        cache = null
    }

    /** Frees the embedding model and database once no search is running. The next [retrieve] reloads them. */
    suspend fun release() = lock.withLock { close() }

    override fun close() {
        closeDatabase()
        embedder?.close()
        embedder = null
    }

    private companion object {
        const val TAG = "RagEngine"
    }
}
