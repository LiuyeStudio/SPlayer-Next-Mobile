package com.splayer.next.plugins

import android.content.Context
import android.provider.Settings
import android.util.Log
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.security.MessageDigest
import java.io.ByteArrayInputStream
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.zip.GZIPInputStream
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec

/**
 * 网易云原生取址器
 *
 * 后台自主续窗时渲染层被冻结，曲址解析必须下沉到原生。这里把渲染层
 * online/netease 的 eapi 加密链（md5 签名后 AES-128-ECB，密钥与域名同
 * electron 桌面端逐行对齐）移植到 Kotlin，HTTP 与登录态复用 HTTP 插件的
 * OkHttp 客户端与持久化 CookieJar。只实现 song/url v1 一条端点；
 * Cookie 失效、网络失败、无版权一律静默返回 null，交回渲染层兜底链路
 */
internal object NeteaseTrackResolver {
    private const val TAG = "NeteaseResolver"

    /** eapi AES 密钥，与渲染层 online/netease/config.ts 一致 */
    private const val EAPI_KEY = "e82ckenh8dichen8"

    /** eapi 加密接口域名，与渲染层 EAPI_DOMAIN 一致 */
    private const val EAPI_DOMAIN = "https://interfacepc.music.163.com"

    /** cookie 读取的基础域 */
    private const val BASE_DOMAIN = "music.163.com"

    /** eapi 请求的 UA，与渲染层 UA_MAP.api.iphone 一致 */
    private const val USER_AGENT =
        "NeteaseMusic 9.0.90/5038 (iPhone; iOS 16.2; zh_CN)"

    /** 单次取址超时，毫秒，与渲染层 REQUEST_TIMEOUT_MS 一致 */
    private const val REQUEST_TIMEOUT_MS = 20_000L

    /** eapi 请求序号，防止服务端去重 */
    private val requestSerial = AtomicLong(0)

    /** 解析出的播放地址 */
    internal data class ResolvedUrl(
        val url: String,
        /** 是否试听片段 */
        val trial: Boolean,
    )

    /**
     * 解析网易云播放地址
     * @param context - 服务上下文，用于读取设备标识
     * @param songId - 云端 songId
     * @param level - 官方 song/url 的 level 参数（standard/exhigh/lossless 等）
     * @returns 播放地址，取址失败、无版权或登录失效时为 null
     */
    internal fun resolve(context: Context, songId: String, level: String): ResolvedUrl? {
        val plugin = SplayerHttpPlugin.shared ?: return null
        return runCatching { request(plugin, context, songId, level) }
            .onFailure { Log.w(TAG, "原生取址失败 songId=$songId: ${it.message}") }
            .getOrNull()
    }

    /**
     * 发起一次 eapi 取址请求
     * @param plugin - HTTP 插件，提供客户端与 Cookie
     * @param context - 服务上下文
     * @param songId - 云端 songId
     * @param level - 音质档位
     * @returns 播放地址，不可用时为 null
     */
    private fun request(
        plugin: SplayerHttpPlugin,
        context: Context,
        songId: String,
        level: String,
    ): ResolvedUrl? {
        val cookies = parseCookies(plugin.platformCookieString(BASE_DOMAIN))
        val uri = "/api/song/enhance/player/url/v1"
        val payload = JSONObject().apply {
            put("header", buildEapiHeader(context, cookies))
            put("body", JSONObject().apply {
                put("ids", "[$songId]")
                put("level", level)
                put("encodeType", "flac")
            })
        }.toString()
        val encrypted = eapiEncrypt(uri, payload)
        val form = "application/x-www-form-urlencoded".toMediaType()
        val request = Request.Builder()
            .url("$EAPI_DOMAIN/eapi/${uri.removePrefix("/api/")}")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .header("User-Agent", USER_AGENT)
            .post(encrypted.toRequestBody(form))
            .build()
        val client = plugin.requestClient().newBuilder()
            .callTimeout(REQUEST_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .build()
        client.newCall(request).execute().use { response ->
            val gzip = response.header("x-aeapi-gzip") == "true"
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful && text.isEmpty()) return null
            val parsed = parseResponse(text, gzip) ?: return null
            val data = parsed.optJSONArray("data") ?: return null
            val item = data.optJSONObject(0) ?: return null
            return classify(item)
        }
    }

    /**
     * 分类取址结果，规则与渲染层 classifyNeteasePlayUrl 一致：
     * 有地址且（试听或非 403）即可用
     * @param item - song/url 返回的单曲数据
     * @returns 播放地址，无权限或无版权时为 null
     */
    private fun classify(item: JSONObject): ResolvedUrl? {
        val url = item.optString("url", "")
        if (url.isEmpty()) return null
        val denied = item.optInt("code", 0) == 403
        val trial = !item.isNull("freeTrialInfo")
        if (trial || !denied) return ResolvedUrl(url, trial)
        return null
    }

    /**
     * 组装 eapi 加密体里的客户端 header，字段与渲染层 buildEapiHeader 对齐
     * @param context - 服务上下文
     * @param cookies - jar 里读出的 cookie 名值对
     * @returns header 对象
     */
    private fun buildEapiHeader(context: Context, cookies: Map<String, String>): JSONObject =
        JSONObject().apply {
            put("osver", cookies["osver"] ?: "14")
            put("deviceId", cookies["deviceId"] ?: stableDeviceId(context))
            put("os", cookies["os"] ?: "android")
            put("appver", cookies["appver"] ?: "8.20.20.231215173437")
            put("versioncode", "140")
            put("mobilename", "")
            put("buildver", System.currentTimeMillis().toString().take(10))
            put("resolution", "1920x1080")
            put("__csrf", cookies["__csrf"] ?: "")
            put("channel", cookies["channel"] ?: "xiaomi")
            put("requestId", requestSerial.incrementAndGet().toString())
            cookies["MUSIC_U"]?.takeIf { it.isNotEmpty() }?.let { put("MUSIC_U", it) }
            cookies["MUSIC_A"]?.takeIf { it.isNotEmpty() }?.let { put("MUSIC_A", it) }
            cookies["NMTID"]?.takeIf { it.isNotEmpty() }?.let { put("NMTID", it) }
        }

    /**
     * 读取设备稳定标识，eapi header 需要一个持续不变的 deviceId
     * @param context - 服务上下文
     * @returns ANDROID_ID，取不到时空串
     */
    private fun stableDeviceId(context: Context): String =
        Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID) ?: ""

    /**
     * 把 Cookie 头串拆成名值对
     * @param raw - 分号分隔的 cookie 串
     * @returns 名值对
     */
    private fun parseCookies(raw: String): Map<String, String> =
        raw.split(";")
            .mapNotNull { pair ->
                val index = pair.indexOf('=')
                if (index <= 0) return@mapNotNull null
                pair.substring(0, index).trim() to pair.substring(index + 1).trim()
            }
            .toMap()

    /**
     * eapi 加密：md5 签名后 AES-128-ECB 输出十六进制
     * @param uri - 接口路径，参与签名
     * @param text - 加密体明文
     * @returns 十六进制密文
     */
    private fun eapiEncrypt(uri: String, text: String): String {
        val digest = md5Hex("nobody${uri}use${text}md5forencrypt")
        val data = "$uri-36cd479b6b5-$text-36cd479b6b5-$digest"
        val cipher = Cipher.getInstance("AES/ECB/PKCS5Padding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(EAPI_KEY.toByteArray(Charsets.UTF_8), "AES"))
        return cipher.doFinal(data.toByteArray(Charsets.UTF_8)).toHexString()
    }

    /**
     * 解析响应体，明文 JSON 或服务端强制加密的十六进制都支持
     * @param text - 响应文本
     * @param gzip - 密文是否 gzip 压缩（响应头 x-aeapi-gzip）
     * @returns 响应体，无法解析时为 null
     */
    private fun parseResponse(text: String, gzip: Boolean): JSONObject? {
        val trimmed = text.trim()
        if (trimmed.startsWith("{")) {
            return runCatching { JSONObject(trimmed) }.getOrNull()
        }
        if (trimmed.isEmpty() || !trimmed.all { it.isDigit() || it in 'a'..'f' || it in 'A'..'F' }) {
            return null
        }
        val cipher = Cipher.getInstance("AES/ECB/PKCS5Padding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(EAPI_KEY.toByteArray(Charsets.UTF_8), "AES"))
        val plain = cipher.doFinal(trimmed.chunked(2).map { it.toInt(16).toByte() }.toByteArray())
        val bytes = if (gzip) {
            GZIPInputStream(ByteArrayInputStream(plain)).use { it.readBytes() }
        } else {
            plain
        }
        return runCatching { JSONObject(String(bytes, Charsets.UTF_8)) }.getOrNull()
    }

    /**
     * 计算十六进制 MD5
     * @param text - 原文
     * @returns 十六进制摘要
     */
    private fun md5Hex(text: String): String =
        MessageDigest.getInstance("MD5")
            .digest(text.toByteArray(Charsets.UTF_8))
            .toHexString()

    /**
     * 字节转十六进制
     * @receiver 字节数组
     * @returns 小写十六进制串
     */
    private fun ByteArray.toHexString(): String =
        joinToString("") { "%02x".format(it) }
}
