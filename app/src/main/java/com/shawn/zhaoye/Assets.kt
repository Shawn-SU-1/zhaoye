package com.shawn.zhaoye

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import java.io.File

/**
 * The engine wants real paths: `spk_engine_create` mmaps
 * `spektrafilm_constants.bin` and reads the profile JSON and the SPIR-V
 * kernels from disk. Neither mmap nor fopen reaches into an APK, so the
 * 15 MB of baked resources are unpacked once into filesDir and versioned.
 */
object Assets {

    sealed class SaveResult<out T> {
        data class Ok<T>(val value: T) : SaveResult<T>()
        data class Err(val error: AppError) : SaveResult<Nothing>()
    }

    // android-2: assets/engine/fonts joined the unpack (the three DroidSans
    // faces the edge print is set in), so an installed copy must be redone.
    private const val VERSION = "engine-1.4.0-android-9-vk-direct-fix"

    fun ensureEngine(context: Context): File {
        val root = File(context.filesDir, "engine")
        val marker = File(root, ".unpacked")
        if (marker.isFile && runCatching { marker.readText() }.getOrNull() == VERSION) return root
        val staging = File(context.filesDir, "engine.tmp")
        if (staging.exists()) staging.deleteRecursively()
        staging.mkdirs()
        copy(context, "engine", staging)
        File(staging, ".unpacked").writeText(VERSION)
        if (root.exists()) root.deleteRecursively()
        if (!staging.renameTo(root)) {
            root.mkdirs()
            copy(context, "engine", root)
            marker.writeText(VERSION)
            staging.deleteRecursively()
        }
        return root
    }

    private fun copy(context: Context, assetPath: String, target: File) {
        val children = context.assets.list(assetPath) ?: return
        if (children.isEmpty()) {
            context.assets.open(assetPath).use { input ->
                target.outputStream().use { output -> input.copyTo(output) }
            }
            return
        }
        target.mkdirs()
        for (child in children) copy(context, "$assetPath/$child", File(target, child))
    }

    /**
     * The share path's file: cacheDir/share, which is the one directory
     * `res/xml/file_paths.xml` exposes besides the logs. Kept out of MediaStore
     * on purpose -- a print the user chose to *send* should not also land in
     * the gallery.
     */
    fun saveToShare(context: Context, bitmap: Bitmap): SaveResult<File> {
        var file: File? = null
        return try {
            val dir = File(context.cacheDir, "share").apply { mkdirs() }
            dir.listFiles()?.sortedByDescending { it.lastModified() }?.drop(3)?.forEach { it.delete() }
            file = File(dir, "ZHAOYE_${System.currentTimeMillis()}.jpg")
            val compressed = file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 95, it) }
            if (!compressed || file.length() <= 0L) {
                file.delete()
                val err = AppError.classifySaveFailure(toShare = true, detail = "JPEG compress returned false or empty file")
                Diag.log("EXPORT", err.diagMessage())
                return SaveResult.Err(err)
            }
            SaveResult.Ok(file)
        } catch (t: Throwable) {
            file?.delete()
            val err = AppError.classifySaveFailure(toShare = true, throwable = t)
            Diag.log("EXPORT", err.diagMessage())
            SaveResult.Err(err)
        }
    }

    /** The system chooser, from the Application context, hence the new task. */
    fun shareImage(context: Context, file: File): Boolean = runCatching {
        val uri: Uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "image/jpeg"
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(send, "分享成片").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    }.getOrElse {
        Diag.log("EXPORT", "share failed: $it")
        false
    }

    fun saveToGallery(context: Context, bitmap: Bitmap): SaveResult<String> {
        val resolver = context.contentResolver
        var insertedUri: Uri? = null
        return try {
            val name = "ZHAOYE_${System.currentTimeMillis()}.jpg"
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, name)
                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Zhaoye")
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
            }
            val uri: Uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: return SaveResult.Err(
                    AppError.classifySaveFailure(toShare = false, detail = "MediaStore insert returned null"),
                )
            insertedUri = uri
            val compressed = resolver.openOutputStream(uri)?.use { out ->
                bitmap.compress(Bitmap.CompressFormat.JPEG, 95, out)
            } ?: false
            if (!compressed) {
                runCatching { resolver.delete(uri, null, null) }
                val err = AppError.classifySaveFailure(toShare = false, detail = "JPEG compress returned false")
                Diag.log("EXPORT", err.diagMessage())
                return SaveResult.Err(err)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val ready = ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }
                resolver.update(uri, ready, null, null)
            }
            SaveResult.Ok(name)
        } catch (t: Throwable) {
            insertedUri?.let { uri -> runCatching { resolver.delete(uri, null, null) } }
            val err = AppError.classifySaveFailure(toShare = false, throwable = t)
            Diag.log("EXPORT", err.diagMessage())
            SaveResult.Err(err)
        }
    }
}
