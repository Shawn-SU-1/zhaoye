package com.shawn.zhaoye

/**
 * Stable, user-facing error code taxonomy for Zhaoye.
 *
 * UI surfaces show the code, plain-language cause, and actionable suggestion;
 * raw engine/system messages remain in [Diag] logs so bug reports stay exact.
 */
enum class AppErrorCode(val id: String) {
    ENG_INIT_FAILED("ZY-ENG-001"),
    ENG_NOT_READY("ZY-ENG-002"),
    ENG_REBUILD_FAILED("ZY-ENG-003"),

    VK_DEVICE_LOST("ZY-VK-001"),
    VK_BUFFER_LIMIT("ZY-VK-002"),

    RAW_COPY_FAILED("ZY-RAW-001"),
    RAW_UNSUPPORTED("ZY-RAW-002"),
    RAW_DECODE_FAILED("ZY-RAW-003"),

    IMG_READ_FAILED("ZY-IMG-001"),
    IMG_OPEN_FAILED("ZY-IMG-002"),

    PRM_REJECTED("ZY-PRM-001"),
    PRM_GATE_MISMATCH("ZY-PRM-002"),

    RND_FAILED("ZY-RND-001"),

    EXP_NO_FRAME("ZY-EXP-001"),
    EXP_OOM("ZY-EXP-002"),
    EXP_OVERSCAN_FAILED("ZY-EXP-003"),
    EXP_SAVE_GALLERY("ZY-EXP-004"),
    EXP_SAVE_SHARE("ZY-EXP-005"),
    EXP_RENDER_FAILED("ZY-EXP-006"),

    UPD_NETWORK("ZY-UPD-001"),
    UPD_MANIFEST("ZY-UPD-002"),
}

data class AppError(
    val code: AppErrorCode,
    val reason: String,
    val suggestion: String = "",
    val rawDetail: String = "",
) {
    fun userMessage(): String =
        if (suggestion.isBlank()) "[${code.id}] $reason"
        else "[${code.id}] $reason · $suggestion"

    fun diagMessage(): String =
        if (rawDetail.isBlank()) "[${code.id}] $reason"
        else "[${code.id}] $reason | raw=$rawDetail"

    companion object {
        fun isVulkanDeviceLost(raw: String): Boolean {
            val s = raw.lowercase()
            return s.contains("vkresult -4") ||
                s.contains("vk_error_device_lost") ||
                s.contains("device lost")
        }

        fun isVulkanBufferLimit(raw: String): Boolean {
            val s = raw.lowercase()
            return s.contains("maxstoragebufferrange") ||
                s.contains("out of device memory") ||
                s.contains("vkresult -2")
        }

        fun classifyRawFailure(raw: String): AppError {
            val trimmed = raw.trim()
            val lower = trimmed.lowercase()
            return when {
                lower.contains("nikon he") ||
                    lower.contains("unsupported raw") ||
                    lower.contains("not supported") -> AppError(
                    code = AppErrorCode.RAW_UNSUPPORTED,
                    reason = "暂不支持这种 RAW 编码格式",
                    suggestion = "可在相机改拍无损压缩 RAW 或转 DNG 后重试",
                    rawDetail = trimmed,
                )
                lower.contains("out of memory") || lower.contains("bad_alloc") -> AppError(
                    code = AppErrorCode.EXP_OOM,
                    reason = "可用内存不足，无法解开这张 RAW",
                    suggestion = "关闭后台应用或降低导出尺寸后重试",
                    rawDetail = trimmed,
                )
                else -> AppError(
                    code = AppErrorCode.RAW_DECODE_FAILED,
                    reason = "这张 RAW 解码失败",
                    suggestion = "请确认文件完整且为常见相机 RAW 格式",
                    rawDetail = trimmed,
                )
            }
        }

        fun classifyRenderFailure(raw: String, forExport: Boolean = false): AppError {
            val trimmed = raw.trim()
            return when {
                isVulkanDeviceLost(trimmed) -> AppError(
                    code = AppErrorCode.VK_DEVICE_LOST,
                    reason = "GPU 渲染超时或掉线",
                    suggestion = "已尝试重建引擎，建议改用 3200 长边",
                    rawDetail = trimmed,
                )
                isVulkanBufferLimit(trimmed) -> AppError(
                    code = AppErrorCode.VK_BUFFER_LIMIT,
                    reason = "画面尺寸超出手机 GPU 单缓冲上限",
                    suggestion = "请降低导出长边后重试",
                    rawDetail = trimmed,
                )
                trimmed.contains("gate's shape", ignoreCase = true) -> AppError(
                    code = AppErrorCode.PRM_GATE_MISMATCH,
                    reason = "当前片门画幅与照片比例不匹配",
                    suggestion = "请将画幅切回「自动」",
                    rawDetail = trimmed,
                )
                forExport -> AppError(
                    code = AppErrorCode.EXP_RENDER_FAILED,
                    reason = "导出冲印失败",
                    suggestion = "可换较小尺寸重试，或在设置中导出诊断日志",
                    rawDetail = trimmed,
                )
                else -> AppError(
                    code = AppErrorCode.RND_FAILED,
                    reason = "冲印渲染失败",
                    suggestion = "请重试或在设置中导出诊断日志",
                    rawDetail = trimmed,
                )
            }
        }

        fun classifySaveFailure(toShare: Boolean, throwable: Throwable? = null, detail: String = ""): AppError {
            val raw = detail.ifBlank { throwable?.toString().orEmpty() }
            if (toShare) {
                return AppError(
                    code = AppErrorCode.EXP_SAVE_SHARE,
                    reason = "写入分享文件失败",
                    suggestion = "请检查手机剩余存储空间后重试",
                    rawDetail = raw,
                )
            }
            val isPermission = throwable is SecurityException ||
                raw.contains("SecurityException", ignoreCase = true) ||
                raw.contains("EACCES", ignoreCase = true)
            return AppError(
                code = AppErrorCode.EXP_SAVE_GALLERY,
                reason = if (isPermission) "没有相册写入权限" else "写入相册失败",
                suggestion = if (isPermission) {
                    "请在系统应用权限中允许存储权限，或改用「系统分享」保存"
                } else {
                    "请检查手机剩余存储空间后重试"
                },
                rawDetail = raw,
            )
        }
    }
}
