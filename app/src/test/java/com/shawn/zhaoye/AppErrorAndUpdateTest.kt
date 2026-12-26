package com.shawn.zhaoye

import android.media.ExifInterface
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppErrorAndUpdateTest {

    @Test
    fun classifyRenderAndRawErrors() {
        val lost = AppError.classifyRenderFailure("vkQueueSubmit failed: VkResult -4 (device lost)", forExport = true)
        assertEquals(AppErrorCode.VK_DEVICE_LOST, lost.code)
        assertTrue(lost.userMessage().startsWith("[ZY-VK-001]"))
        assertTrue(lost.diagMessage().contains("VkResult -4"))

        val buf = AppError.classifyRenderFailure("buffer exceeds maxStorageBufferRange", forExport = true)
        assertEquals(AppErrorCode.VK_BUFFER_LIMIT, buf.code)

        val gate = AppError.classifyRenderFailure("frame is not the 120_6x6 gate's shape", forExport = false)
        assertEquals(AppErrorCode.PRM_GATE_MISMATCH, gate.code)

        val nikonHe = AppError.classifyRawFailure("Nikon HE/HE* is not supported by LibRaw 0.22.2")
        assertEquals(AppErrorCode.RAW_UNSUPPORTED, nikonHe.code)

        val rawOom = AppError.classifyRawFailure("out of memory for the float frame")
        assertEquals(AppErrorCode.EXP_OOM, rawOom.code)

        val genericRaw = AppError.classifyRawFailure("unpack: Input/output error")
        assertEquals(AppErrorCode.RAW_DECODE_FAILED, genericRaw.code)
    }

    @Test
    fun classifySaveErrors() {
        val perm = AppError.classifySaveFailure(toShare = false, throwable = SecurityException("no permission"))
        assertEquals(AppErrorCode.EXP_SAVE_GALLERY, perm.code)
        assertTrue(perm.reason.contains("权限"))

        val share = AppError.classifySaveFailure(toShare = true, detail = "disk full")
        assertEquals(AppErrorCode.EXP_SAVE_SHARE, share.code)
        assertTrue(share.diagMessage().contains("disk full"))
    }

    @Test
    fun versionComparisonHandlesNumericAndPrerelease() {
        assertTrue(UpdateChecker.isNewer("0.2.10", "0.2.9"))
        assertTrue(UpdateChecker.isNewer("0.3.0", "0.2.5"))
        assertFalse(UpdateChecker.isNewer("0.2.5", "0.2.5"))
        assertFalse(UpdateChecker.isNewer("0.2.4", "0.2.5"))
        // Stable release beats pre-release of same version
        assertTrue(UpdateChecker.isNewer("0.2.5", "0.2.5-rc1"))
        assertFalse(UpdateChecker.isNewer("0.2.5-rc1", "0.2.5"))
        assertTrue(UpdateChecker.isNewer("0.2.5-rc2", "0.2.5-rc1"))
        assertTrue(UpdateChecker.isNewer("0.2.5-rc10", "0.2.5-rc2"))
        assertFalse(UpdateChecker.isNewer("0.2.5-rc2", "0.2.5-rc10"))
        assertTrue(UpdateChecker.isNewer("0.2.6-beta1", "0.2.5"))
    }

    @Test
    fun downloadUrlAllowlistBlocksUntrustedOrPlaintextHosts() {
        assertTrue(
            UpdateChecker.isAllowedDownloadUrl(
                "https://github.com/Shawn-SU-1/zhaoye/releases/download/v0.2.6/Zhaoye-0.2.6-arm64-v8a.apk",
                UpdateChecker.UrlKind.Github,
            ),
        )
        assertTrue(
            UpdateChecker.isAllowedDownloadUrl(
                "https://wwbjy.lanzouv.com/b0hebl34b",
                UpdateChecker.UrlKind.Domestic,
            ),
        )
        assertTrue(
            UpdateChecker.isAllowedDownloadUrl(
                "https://pan.baidu.com/s/1f_aZvZQsR4no8KrLcxiJHQ?pwd=h1ec",
                UpdateChecker.UrlKind.Baidu,
            ),
        )
        assertTrue(
            UpdateChecker.isAllowedDownloadUrl(
                "https://zhaoye.8889.hair/",
                UpdateChecker.UrlKind.Website,
            ),
        )

        // Rejected cases: plaintext HTTP, wrong repo, spoofed subdomain/suffix
        assertFalse(
            UpdateChecker.isAllowedDownloadUrl(
                "http://zhaoye.8889.hair/",
                UpdateChecker.UrlKind.Website,
            ),
        )
        assertFalse(
            UpdateChecker.isAllowedDownloadUrl(
                "https://github.com/attacker/zhaoye/releases/download/v9.9.9/evil.apk",
                UpdateChecker.UrlKind.Github,
            ),
        )
        assertFalse(
            UpdateChecker.isAllowedDownloadUrl(
                "https://github.com/Shawn-SU-1/zhaoye/../../attacker/evil/releases/download/v9/evil.apk",
                UpdateChecker.UrlKind.Github,
            ),
        )
        assertFalse(
            UpdateChecker.isAllowedDownloadUrl(
                "https://user:pass@github.com/Shawn-SU-1/zhaoye/releases/download/v0.2.6/a.apk",
                UpdateChecker.UrlKind.Github,
            ),
        )
        assertFalse(
            UpdateChecker.isAllowedDownloadUrl(
                "https://github.com:8443/Shawn-SU-1/zhaoye/releases/download/v0.2.6/a.apk",
                UpdateChecker.UrlKind.Github,
            ),
        )
        assertFalse(
            UpdateChecker.isAllowedDownloadUrl(
                "https://lanzouv.com.evil.example/b0hebl34b",
                UpdateChecker.UrlKind.Domestic,
            ),
        )
        assertFalse(
            UpdateChecker.isAllowedDownloadUrl(
                "https://evil.example/malware.apk",
                UpdateChecker.UrlKind.Baidu,
            ),
        )
    }

    @Test
    fun exifOrientedDimensionsAndShootMillis() {
        assertEquals(4000 to 3000, DarkroomViewModel.orientedDimensions(4000, 3000, ExifInterface.ORIENTATION_NORMAL))
        assertEquals(4000 to 3000, DarkroomViewModel.orientedDimensions(4000, 3000, ExifInterface.ORIENTATION_ROTATE_180))
        assertEquals(3000 to 4000, DarkroomViewModel.orientedDimensions(4000, 3000, ExifInterface.ORIENTATION_ROTATE_90))
        assertEquals(3000 to 4000, DarkroomViewModel.orientedDimensions(4000, 3000, ExifInterface.ORIENTATION_ROTATE_270))
        assertEquals(3000 to 4000, DarkroomViewModel.orientedDimensions(4000, 3000, ExifInterface.ORIENTATION_TRANSPOSE))
        assertEquals(3000 to 4000, DarkroomViewModel.orientedDimensions(4000, 3000, ExifInterface.ORIENTATION_TRANSVERSE))

        assertNotNull(DarkroomViewModel.shootMillis("2026:10:29 18:30:00"))
        assertNull(DarkroomViewModel.shootMillis("1970:01:01 00:00:00"))
        assertNull(DarkroomViewModel.shootMillis(""))
    }
}
