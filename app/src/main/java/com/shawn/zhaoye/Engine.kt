package com.shawn.zhaoye

import android.graphics.Bitmap
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write

/**
 * Thin Kotlin face over the C ABI in `jni_bridge.cpp`.
 *
 * One [EngineHandle] per process (the setup tables are expensive: ~830k CAM16
 * inversions and the Hanatos contraction). One [Session] per opened frame; a
 * print-layer edit reprints from the cached negative, which is why the same
 * session is kept while sliders move.
 */
object Engine {
    private const val TAG = "Zhaoye"

    init {
        System.loadLibrary("spektralab")
    }

    external fun nativeCreate(resourcesDir: String): Long
    external fun nativeDestroy(handle: Long)
    external fun nativeLastError(handle: Long): String
    external fun nativeCapabilities(handle: Long): String
    external fun nativeMemoryReport(handle: Long): String
    external fun nativeParamsSchema(handle: Long): String
    external fun nativeBuildInfo(): String

    external fun nativeOpen(
        handle: Long,
        pixels: FloatArray,
        width: Int,
        height: Int,
        deltaJson: String,
    ): Long

    /**
     * Opens an [Bitmap.Config.ARGB_8888] bitmap directly via
     * `AndroidBitmap_lockPixels` without allocating an extra full-frame
     * `IntArray` or `FloatArray` on the Java heap.
     */
    external fun nativeOpenBitmap(
        handle: Long,
        bitmap: Bitmap,
        deltaJson: String,
    ): Long

    /**
     * Decodes a RAW file and opens it in one call. `info` is a one-element
     * out-array that receives the decoder's JSON (camera, sizes, timings) or
     * `{"error":...}`.
     */
    external fun nativeOpenRaw(
        handle: Long,
        path: String,
        longEdge: Int,
        deltaJson: String,
        info: Array<String?>,
    ): Long

    external fun nativeSetParams(handle: Long, deltaJson: String): String
    external fun nativeGetParams(handle: Long): String
    external fun nativeProgressPercent(handle: Long): Double
    external fun nativeProgressJson(handle: Long): String
    external fun nativeOverscanGeometry(handle: Long): String

    /** Header (int32 width, int32 height) followed by RGBA8 pixels. */
    external fun nativeRender(handle: Long, tier: String, fullRender: Boolean): ByteArray?
    external fun nativeConsumeRenderOom(): Boolean
    external fun nativeCloseSession(handle: Long)
}

class EngineHandle private constructor(private val handle: Long) {

    private val released = AtomicBoolean(handle == 0L)
    // Shared lock protects every native handle access against concurrent
    // teardown: reads (open/render/progress/params) run concurrently, while
    // close/release take the write lock so `spk_engine_destroy` never races
    // with an active `Session` call or `spk_session_release`.
    private val lifecycleLock = ReentrantReadWriteLock()
    private val activeSessions = HashSet<Session>()
    private val sessionsLock = Any()

    val isReady: Boolean get() = handle != 0L && !released.get()
    val lastError: String
        get() = lifecycleLock.read {
            if (!isReady) "engine not created" else Engine.nativeLastError(handle)
        }
    val capabilities: String
        get() = lifecycleLock.read {
            if (!isReady) "{}" else Engine.nativeCapabilities(handle)
        }
    val memoryReport: String
        get() = lifecycleLock.read {
            if (!isReady) "{}" else Engine.nativeMemoryReport(handle)
        }

    companion object {
        fun create(resourcesDir: String): EngineHandle {
            val handle = Engine.nativeCreate(resourcesDir)
            if (handle == 0L) {
                Log.e("Zhaoye", "engine creation failed: ${Engine.nativeLastError(0)}")
            }
            return EngineHandle(handle)
        }
    }

    private fun registerSession(sessionHandle: Long): Session {
        val created = Session(this, sessionHandle)
        synchronized(sessionsLock) {
            activeSessions.add(created)
        }
        return created
    }

    internal fun <T> withLiveSession(session: Session, fallback: T, block: () -> T): T =
        lifecycleLock.read {
            if (!isReady || session.isClosed) fallback else block()
        }

    internal fun closeSession(session: Session) {
        lifecycleLock.write {
            closeSessionLocked(session)
        }
    }

    private fun closeSessionLocked(session: Session) {
        if (session.markClosed()) {
            Engine.nativeCloseSession(session.nativeHandle)
        }
        synchronized(sessionsLock) {
            activeSessions.remove(session)
        }
    }

    /**
     * @param pixels tightly packed float32 RGB, sRGB-encoded 0..1 (the delta
     * says so, so the engine decodes it on ingest).
     */
    fun open(pixels: FloatArray, width: Int, height: Int, deltaJson: String): Session? =
        lifecycleLock.read {
            if (!isReady) return@read null
            val session = Engine.nativeOpen(handle, pixels, width, height, deltaJson)
            if (session == 0L) {
                Log.e("Zhaoye", "open failed: ${Engine.nativeLastError(handle)}")
                return@read null
            }
            registerSession(session)
        }

    /**
     * Opens a decoded [Bitmap] with minimal Java-heap overhead. For
     * [Bitmap.Config.ARGB_8888] bitmaps this reads straight through
     * `AndroidBitmap_lockPixels` in C++.
     */
    fun openBitmap(bitmap: Bitmap, deltaJson: String): Session? {
        if (bitmap.isRecycled) return null
        if (bitmap.config != Bitmap.Config.ARGB_8888) {
            return open(bitmap.toIngestPixels(), bitmap.width, bitmap.height, deltaJson)
        }
        return lifecycleLock.read {
            if (!isReady) return@read null
            val session = Engine.nativeOpenBitmap(handle, bitmap, deltaJson)
            if (session == 0L) {
                Log.e("Zhaoye", "openBitmap failed: ${Engine.nativeLastError(handle)}")
                return@read null
            }
            registerSession(session)
        }
    }

    /** Returns the session, and fills `info[0]` with the decode report. */
    fun openRaw(path: String, longEdge: Int, deltaJson: String, info: Array<String?>): Session? =
        lifecycleLock.read {
            if (!isReady) return@read null
            val session = Engine.nativeOpenRaw(handle, path, longEdge, deltaJson, info)
            if (session == 0L) {
                Log.w("Zhaoye", "raw open failed: ${info[0]}")
                return@read null
            }
            registerSession(session)
        }

    fun release() {
        lifecycleLock.write {
            if (!released.compareAndSet(false, true) || handle == 0L) return@write
            val pending = synchronized(sessionsLock) {
                activeSessions.toList().also { activeSessions.clear() }
            }
            for (session in pending) {
                if (session.markClosed()) {
                    Engine.nativeCloseSession(session.nativeHandle)
                }
            }
            Engine.nativeDestroy(handle)
        }
    }
}

class Session internal constructor(
    private val owner: EngineHandle,
    internal val nativeHandle: Long,
) {

    private val closed = AtomicBoolean(nativeHandle == 0L)

    @Volatile
    var lastErrorOom: Boolean = false
        private set

    internal val isClosed: Boolean get() = closed.get()

    internal fun ownerLastError(): String = owner.lastError

    internal fun markClosed(): Boolean =
        closed.compareAndSet(false, true) && nativeHandle != 0L

    /** Returns the engine's reply, whose `invalidated` field says what a render will rebuild. */
    fun setParams(deltaJson: String): String =
        owner.withLiveSession(this, "{}") { Engine.nativeSetParams(nativeHandle, deltaJson) }

    fun params(): String =
        owner.withLiveSession(this, "{}") { Engine.nativeGetParams(nativeHandle) }

    fun progressPercent(): Float =
        owner.withLiveSession(this, 0f) {
            Engine.nativeProgressPercent(nativeHandle).toFloat().coerceIn(0f, 100f)
        }

    fun progressJson(): String =
        owner.withLiveSession(this, "{}") { Engine.nativeProgressJson(nativeHandle) }

    fun overscanGeometryJson(): String =
        owner.withLiveSession(this, "{\"valid\":false}") {
            Engine.nativeOverscanGeometry(nativeHandle)
        }

    /**
     * @param fullRender true runs the whole press again (`spk_render`), false
     * reprints from the cached negative (`spk_reprint`). After a film-side
     * edit the negative is invalid, so the caller passes true.
     */
    fun render(tier: String = "live", fullRender: Boolean = false): Bitmap? =
        owner.withLiveSession(this, null) {
            lastErrorOom = false
            val bytes = Engine.nativeRender(nativeHandle, tier, fullRender) ?: run {
                if (Engine.nativeConsumeRenderOom()) lastErrorOom = true
                return@withLiveSession null
            }
            if (bytes.size < 8) return@withLiveSession null
            val header = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            val width = header.int
            val height = header.int
            if (width <= 0 || height <= 0) return@withLiveSession null
            val pixelBytes = width.toLong() * height.toLong() * 4L
            if (pixelBytes <= 0L || pixelBytes > Int.MAX_VALUE.toLong() || bytes.size.toLong() < 8L + pixelBytes) {
                Log.e("Zhaoye", "render returned truncated buffer: ${bytes.size} bytes for ${width}x$height")
                return@withLiveSession null
            }
            try {
                val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                val pixels = ByteBuffer.wrap(bytes, 8, pixelBytes.toInt()).order(ByteOrder.LITTLE_ENDIAN)
                bitmap.copyPixelsFromBuffer(pixels)
                bitmap
            } catch (oom: OutOfMemoryError) {
                lastErrorOom = true
                Log.e("Zhaoye", "render bitmap allocation OOM for ${width}x$height", oom)
                null
            }
        }

    fun close() {
        owner.closeSession(this)
    }
}

/** Decodes a [Bitmap] into the engine's ingest format: float32 RGB, sRGB-encoded. */
fun Bitmap.toIngestPixels(): FloatArray {
    val w = width
    val h = height
    val row = IntArray(w)
    val out = FloatArray(w * h * 3)
    var o = 0
    for (y in 0 until h) {
        getPixels(row, 0, w, 0, y, w, 1)
        for (pixel in row) {
            out[o++] = ((pixel shr 16) and 0xFF) / 255f
            out[o++] = ((pixel shr 8) and 0xFF) / 255f
            out[o++] = (pixel and 0xFF) / 255f
        }
    }
    return out
}
