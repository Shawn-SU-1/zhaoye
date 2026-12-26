package com.shawn.zhaoye

import android.content.Context
import android.text.Html
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.launch
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONException
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL

data class UpdateInfo(
    val currentVersion: String,
    val version: String,
    val githubUrl: String,
    val domesticUrl: String,
    val domesticPassword: String,
    val baiduUrl: String,
    val baiduPassword: String,
    val websiteUrl: String,
    val notes: String,
    val source: String = "",
)

enum class UpdateCheckStatus {
    UpdateAvailable,
    UpToDate,
    NetworkError,
    ManifestError,
}

data class UpdateCheckResult(
    val status: UpdateCheckStatus,
    val update: UpdateInfo? = null,
    val latest: UpdateInfo? = null,
    val source: String? = null,
    val error: AppError? = null,
)

/**
 * Checks several public endpoints in parallel and converges quickly once the
 * fastest healthy endpoint responds. All download URLs returned by manifests
 * are verified against strict HTTPS host allowlists so a compromised mirror
 * cannot redirect users to untrusted domains.
 */
object UpdateChecker {
    const val DOMESTIC_DOWNLOAD_URL = "https://wwbjy.lanzouv.com/b0hebl34b"
    const val DOMESTIC_DOWNLOAD_PASSWORD = "23nt"
    const val BAIDU_DOWNLOAD_URL =
        "https://pan.baidu.com/s/1f_aZvZQsR4no8KrLcxiJHQ?pwd=h1ec"
    const val BAIDU_DOWNLOAD_PASSWORD = "h1ec"
    const val WEBSITE_URL = "https://zhaoye.8889.hair"
    const val GITHUB_RELEASES_PAGE = "https://github.com/Shawn-SU-1/zhaoye/releases"

    private const val CONVERGENCE_WINDOW_MS = 900L
    private const val OVERALL_TIMEOUT_MS = 7_500L
    private val VERSION_NUMBER_REGEX = Regex("""\d+""")

    private val manifestUrls = listOf(
        "$WEBSITE_URL/update.json",
        "https://gcore.jsdelivr.net/gh/Shawn-SU-1/zhaoye@main/update.json",
        "https://testingcf.jsdelivr.net/gh/Shawn-SU-1/zhaoye@main/update.json",
        "https://ghfast.top/https://raw.githubusercontent.com/Shawn-SU-1/zhaoye/main/update.json",
        "https://ghproxy.net/https://raw.githubusercontent.com/Shawn-SU-1/zhaoye/main/update.json",
        "https://raw.githubusercontent.com/Shawn-SU-1/zhaoye/main/update.json",
    )

    private sealed class SourceOutcome {
        data class Ok(val info: UpdateInfo) : SourceOutcome()
        data class Invalid(val source: String, val reason: String) : SourceOutcome()
        data class Network(val source: String, val reason: String) : SourceOutcome()
    }

    suspend fun check(context: Context): UpdateCheckResult = withContext(Dispatchers.IO) {
        val current = currentVersion(context)
        val outcomes = mutableListOf<SourceOutcome>()
        val probeScope = kotlinx.coroutines.CoroutineScope(
            kotlinx.coroutines.SupervisorJob() + Dispatchers.IO,
        )
        val callerCancel = currentCoroutineContext()[Job]?.invokeOnCompletion { cause ->
            if (cause != null) probeScope.cancel()
        }
        val channel = Channel<SourceOutcome>(manifestUrls.size)
        try {
            manifestUrls.forEach { url ->
                probeScope.launch {
                    val outcome = try {
                        val info = fetchManifest(url, current)
                        SourceOutcome.Ok(info)
                    } catch (c: CancellationException) {
                        throw c
                    } catch (e: ManifestFormatException) {
                        SourceOutcome.Invalid(url, e.message ?: "invalid manifest")
                    } catch (e: JSONException) {
                        SourceOutcome.Invalid(url, e.message ?: "invalid json")
                    } catch (t: Throwable) {
                        SourceOutcome.Network(url, t.message ?: t.javaClass.simpleName)
                    }
                    channel.trySend(outcome)
                }
            }

            var received = 0
            var firstSuccessAt = 0L
            val deadline = System.currentTimeMillis() + OVERALL_TIMEOUT_MS
            while (received < manifestUrls.size) {
                val now = System.currentTimeMillis()
                val remaining = if (firstSuccessAt > 0L) {
                    minOf(deadline - now, (firstSuccessAt + CONVERGENCE_WINDOW_MS) - now)
                } else {
                    deadline - now
                }
                if (remaining <= 0L) break
                val item = withTimeoutOrNull(remaining) { channel.receive() } ?: break
                outcomes += item
                received += 1
                if (item is SourceOutcome.Ok && firstSuccessAt == 0L) {
                    firstSuccessAt = System.currentTimeMillis()
                }
            }
        } finally {
            callerCancel?.dispose()
            probeScope.cancel()
            channel.close()
        }

        val candidates = outcomes.filterIsInstance<SourceOutcome.Ok>().map { it.info }
        var newest: UpdateInfo? = null
        for (candidate in candidates) {
            if (newest == null || isNewer(candidate.version, newest.version)) {
                newest = candidate
            }
        }

        if (newest == null) {
            val feedOutcome = try {
                val feedInfo = fetchReleaseFeed(current)
                if (feedInfo != null) SourceOutcome.Ok(feedInfo)
                else SourceOutcome.Invalid("$GITHUB_RELEASES_PAGE.atom", "empty release feed")
            } catch (c: CancellationException) {
                throw c
            } catch (t: Throwable) {
                SourceOutcome.Network("$GITHUB_RELEASES_PAGE.atom", t.message ?: t.javaClass.simpleName)
            }
            outcomes += feedOutcome
            if (feedOutcome is SourceOutcome.Ok) newest = feedOutcome.info
        }

        val failureSummary = outcomes
            .filterNot { it is SourceOutcome.Ok }
            .joinToString("; ") {
                when (it) {
                    is SourceOutcome.Invalid -> "${shortHost(it.source)}:invalid(${it.reason})"
                    is SourceOutcome.Network -> "${shortHost(it.source)}:net(${it.reason})"
                    is SourceOutcome.Ok -> ""
                }
            }

        if (newest == null) {
            val hasManifestError = outcomes.any { it is SourceOutcome.Invalid }
            val error = if (hasManifestError) {
                AppError(
                    code = AppErrorCode.UPD_MANIFEST,
                    reason = "更新清单数据异常",
                    suggestion = "稍后重试或直接通过下方固定链接下载",
                    rawDetail = failureSummary,
                )
            } else {
                AppError(
                    code = AppErrorCode.UPD_NETWORK,
                    reason = "无法连接更新服务器",
                    suggestion = "请检查网络，或直接打开下方国内下载入口",
                    rawDetail = failureSummary,
                )
            }
            return@withContext UpdateCheckResult(
                status = if (hasManifestError) UpdateCheckStatus.ManifestError else UpdateCheckStatus.NetworkError,
                error = error,
            )
        }

        val hasUpdate = isNewer(newest.version, current)
        UpdateCheckResult(
            status = if (hasUpdate) UpdateCheckStatus.UpdateAvailable else UpdateCheckStatus.UpToDate,
            update = newest.takeIf { hasUpdate },
            latest = newest,
            source = shortHost(newest.source),
        )
    }

    /** Built-in links used only when the live manifest cannot be reached. */
    fun fallbackInfo(currentVersion: String): UpdateInfo = UpdateInfo(
        currentVersion = currentVersion,
        version = currentVersion,
        githubUrl = GITHUB_RELEASES_PAGE,
        domesticUrl = DOMESTIC_DOWNLOAD_URL,
        domesticPassword = DOMESTIC_DOWNLOAD_PASSWORD,
        baiduUrl = BAIDU_DOWNLOAD_URL,
        baiduPassword = BAIDU_DOWNLOAD_PASSWORD,
        websiteUrl = WEBSITE_URL,
        notes = "",
        source = "builtin",
    )

    internal enum class UrlKind { Github, Domestic, Baidu, Website }

    internal fun isAllowedDownloadUrl(url: String, kind: UrlKind): Boolean {
        val parsed = runCatching { URI(url.trim()) }.getOrNull() ?: return false
        if (!parsed.scheme.equals("https", ignoreCase = true)) return false
        if (parsed.userInfo != null) return false
        if (parsed.port != -1 && parsed.port != 443) return false
        val host = parsed.host?.lowercase() ?: return false
        val normPath = parsed.normalize().path.orEmpty()
        return when (kind) {
            UrlKind.Github -> host == "github.com" &&
                normPath.startsWith("/Shawn-SU-1/zhaoye/") &&
                !normPath.contains("..")
            UrlKind.Domestic -> host == "lanzouv.com" ||
                host.endsWith(".lanzouv.com") ||
                host.matches(Regex("""([a-z0-9-]+\.)*lanzou[a-z]\.com"""))
            UrlKind.Baidu -> host == "pan.baidu.com"
            UrlKind.Website -> host == "zhaoye.8889.hair"
        }
    }

    private fun trustedUrl(raw: String, kind: UrlKind, fallback: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return fallback
        return if (isAllowedDownloadUrl(trimmed, kind)) trimmed else fallback
    }

    private class ManifestFormatException(message: String) : IllegalStateException(message)

    private fun JSONObject.optCleanString(key: String): String =
        if (isNull(key)) "" else optString(key).trim()

    private suspend fun fetchManifest(url: String, current: String): UpdateInfo {
        val root = JSONObject(fetchText(url, "application/json", current))
        val version = root.optCleanString("version").trimStart('v', 'V')
        if (version.isEmpty() || versionParts(version).isEmpty()) {
            throw ManifestFormatException("missing or invalid version")
        }
        val rawGithubApk = root.optCleanString("github_apk_url")
        val rawGithubPage = root.optCleanString("github_release_url")
        val rawDomestic = root.optCleanString("domestic_url")
        val rawBaidu = root.optCleanString("baidu_url")
        val rawWebsite = root.optCleanString("website_url")

        // If any supplied URL points to an untrusted host, reject the entire manifest
        // from this mirror rather than silently trusting its version number.
        val suppliedChecks = listOf(
            rawGithubApk to UrlKind.Github,
            rawGithubPage to UrlKind.Github,
            rawDomestic to UrlKind.Domestic,
            rawBaidu to UrlKind.Baidu,
            rawWebsite to UrlKind.Website,
        )
        for ((candidateUrl, kind) in suppliedChecks) {
            if (candidateUrl.isNotEmpty() && !isAllowedDownloadUrl(candidateUrl, kind)) {
                throw ManifestFormatException("untrusted $kind url: $candidateUrl")
            }
        }

        val githubPage = trustedUrl(rawGithubPage, UrlKind.Github, "$GITHUB_RELEASES_PAGE/tag/v$version")
        val githubApk = trustedUrl(rawGithubApk, UrlKind.Github, githubPage)
        val domestic = trustedUrl(rawDomestic, UrlKind.Domestic, DOMESTIC_DOWNLOAD_URL)
        val domesticPassword = root.optCleanString("domestic_password")
            .ifBlank { DOMESTIC_DOWNLOAD_PASSWORD }
        val baidu = trustedUrl(rawBaidu, UrlKind.Baidu, BAIDU_DOWNLOAD_URL)
        val baiduPassword = root.optCleanString("baidu_password")
            .ifBlank { BAIDU_DOWNLOAD_PASSWORD }
        val website = trustedUrl(rawWebsite, UrlKind.Website, WEBSITE_URL)
        return UpdateInfo(
            currentVersion = current,
            version = version,
            githubUrl = githubApk,
            domesticUrl = domestic,
            domesticPassword = domesticPassword,
            baiduUrl = baidu,
            baiduPassword = baiduPassword,
            websiteUrl = website,
            notes = root.optCleanString("release_notes").take(1_600),
            source = url,
        )
    }

    /** Used when a release exists but its manifest is temporarily unavailable. */
    private suspend fun fetchReleaseFeed(current: String): UpdateInfo? {
        val feedUrl = "$GITHUB_RELEASES_PAGE.atom"
        val feed = fetchText(
            feedUrl,
            "application/atom+xml",
            current,
        )
        val entry = Regex("""<entry>([\s\S]*?)</entry>""")
            .find(feed)
            ?.groupValues
            ?.get(1)
            ?: return null
        val tag = Regex("""releases/tag/([^"<]+)""")
            .find(entry)
            ?.groupValues
            ?.get(1)
            ?: return null
        val version = tag.trimStart('v', 'V')
        if (versionParts(version).isEmpty()) return null
        val githubApk = Regex(
            """https://github\.com/Shawn-SU-1/zhaoye/releases/download/[^"<&\s]+\.apk""",
        ).find(entry)?.value ?: "$GITHUB_RELEASES_PAGE/tag/$tag"
        val encodedNotes = Regex("""<content type="html">([\s\S]*?)</content>""")
            .find(entry)
            ?.groupValues
            ?.get(1)
            .orEmpty()
        return UpdateInfo(
            currentVersion = current,
            version = version,
            githubUrl = trustedUrl(githubApk, UrlKind.Github, "$GITHUB_RELEASES_PAGE/tag/$tag"),
            domesticUrl = DOMESTIC_DOWNLOAD_URL,
            domesticPassword = DOMESTIC_DOWNLOAD_PASSWORD,
            baiduUrl = BAIDU_DOWNLOAD_URL,
            baiduPassword = BAIDU_DOWNLOAD_PASSWORD,
            websiteUrl = WEBSITE_URL,
            notes = Html.fromHtml(
                unescapeXml(encodedNotes),
                Html.FROM_HTML_MODE_LEGACY,
            ).toString().trim().take(1_600),
            source = feedUrl,
        )
    }

    private suspend fun fetchText(url: String, accept: String, current: String): String {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 4_000
            readTimeout = 5_000
            requestMethod = "GET"
            instanceFollowRedirects = true
            setRequestProperty("Accept", accept)
            setRequestProperty("User-Agent", "Zhaoye/$current")
            setRequestProperty("Cache-Control", "no-cache")
        }
        val handle = currentCoroutineContext()[Job]?.invokeOnCompletion { cause ->
            if (cause != null) {
                kotlinx.coroutines.CoroutineScope(Dispatchers.IO).launch {
                    runCatching { connection.disconnect() }
                }
            }
        }
        try {
            val code = connection.responseCode
            if (code != HttpURLConnection.HTTP_OK) {
                throw IllegalStateException("HTTP $code: $url")
            }
            val maxBytes = 512 * 1024
            return connection.inputStream.use { stream ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(8192)
                var total = 0
                while (true) {
                    val n = stream.read(buf)
                    if (n < 0) break
                    total += n
                    if (total > maxBytes) {
                        throw IllegalStateException("Response too large (>$maxBytes B): $url")
                    }
                    out.write(buf, 0, n)
                }
                out.toString(Charsets.UTF_8.name())
            }
        } finally {
            handle?.dispose()
            connection.disconnect()
        }
    }

    internal fun isNewer(candidate: String, current: String): Boolean {
        val (aCore, aPre) = splitVersion(candidate)
        val (bCore, bPre) = splitVersion(current)
        if (aCore.isEmpty() || bCore.isEmpty()) return false
        for (index in 0 until maxOf(aCore.size, bCore.size)) {
            val left = aCore.getOrElse(index) { 0 }
            val right = bCore.getOrElse(index) { 0 }
            if (left != right) return left > right
        }
        // Stable release beats pre-release of the same core version (0.2.5 > 0.2.5-rc1).
        if (aPre.isEmpty() && bPre.isNotEmpty()) return true
        if (aPre.isNotEmpty() && bPre.isEmpty()) return false
        if (aPre.isEmpty() && bPre.isEmpty()) return false
        return comparePrerelease(aPre, bPre) > 0
    }

    private fun splitVersion(value: String): Pair<List<Int>, String> {
        val cleaned = value.trim().trimStart('v', 'V').substringBefore('+')
        val dash = cleaned.indexOf('-')
        val corePart = if (dash >= 0) cleaned.substring(0, dash) else cleaned
        val prePart = if (dash >= 0) cleaned.substring(dash + 1).lowercase() else ""
        return versionParts(corePart) to prePart
    }

    private fun comparePrerelease(left: String, right: String): Int {
        val tokenRegex = Regex("""[a-z]+|\d+""")
        val lParts = tokenRegex.findAll(left).map { it.value }.toList()
        val rParts = tokenRegex.findAll(right).map { it.value }.toList()
        for (i in 0 until maxOf(lParts.size, rParts.size)) {
            val a = lParts.getOrNull(i) ?: return -1
            val b = rParts.getOrNull(i) ?: return 1
            val an = a.toIntOrNull()
            val bn = b.toIntOrNull()
            val cmp = when {
                an != null && bn != null -> an.compareTo(bn)
                else -> a.compareTo(b)
            }
            if (cmp != 0) return cmp
        }
        return 0
    }

    private fun versionParts(value: String): List<Int> =
        VERSION_NUMBER_REGEX.findAll(value).mapNotNull { it.value.toIntOrNull() }.toList()

    private fun shortHost(url: String): String =
        runCatching { URI(url).host }.getOrNull().orEmpty().ifBlank { url }

    private fun unescapeXml(value: String): String = value
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")

    private fun currentVersion(context: Context): String = runCatching {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName
    }.getOrNull().orEmpty().ifBlank { "0" }
}
