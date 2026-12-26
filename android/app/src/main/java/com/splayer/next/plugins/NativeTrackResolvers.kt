package com.splayer.next.plugins

import android.content.Context
import android.util.Log
import java.math.BigInteger
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

/**
 * 平台曲址原生解析分发器
 *
 * 后台自主续窗时渲染层被冻结，曲址解析下沉到原生。协议与渲染层
 * src/platform/android/online/{platform} 的适配器逐行对齐：
 * - netease：eapi 加密链（NeteaseTrackResolver）
 * - kugou：gateway.kugou.com Android 签名 + /v5/url 降档链
 * - kuwo：antiserver.kuwo.cn anti.s 直链
 * - migu：app.c.nf.migu.cn listenSong.do 302 直链
 * - qqmusic：u.y.qq.com musicu.fcg UrlGetVkey
 * - local：本地路径直接装载
 * 插件音源与流媒体的解析链路只能在渲染层执行，不进分发，保持渲染层兜底。
 * 全部解析失败静默返回 null，交回渲染层兜底链路
 */
internal object NativeTrackResolvers {
    private const val TAG = "NativeResolvers"

    /** 请求超时，毫秒，与渲染层在线通道一致 */
    private const val REQUEST_TIMEOUT_MS = 20_000L

    /** 酷狗音质降档链，从低到高排序 */
    private val KUGOU_QUALITY_LEVELS = listOf("128", "320", "flac", "high")

    /** 渲染层音质到酷狗档位的映射，与渲染层 QUALITY_MAP 对齐 */
    private val KUGOU_QUALITY_MAP = mapOf(
        "hi-res" to "high",
        "lossless" to "flac",
        "hq" to "320",
        "sq" to "128",
        "lq" to "128",
    )

    /** 酷狗 Android 接口签名盐值，与渲染层 crypto.ts 一致 */
    private const val KUGOU_SIGN_SALT = "OIlwieks28dk2k092lksi2UIkp"

    /** 酷狗取址 key 签名盐值 */
    private const val KUGOU_KEY_SALT = "57ae12eb6890223e355ccfcb74edf70d"

    /** 匿名会话的用户 ID */
    private const val KUGOU_SIGN_USERID = "0"

    /** 酷狗网关地址 */
    private const val KUGOU_GATEWAY_URL = "https://gateway.kugou.com"

    /** 酷狗标准版客户端标识 */
    private const val KUGOU_APPID = "1005"

    /** 酷狗标准版客户端版本 */
    private const val KUGOU_CLIENTVER = "20489"

    /** 酷狗匿名设备占位 dfid，与渲染层 config.ts 一致 */
    private const val KUGOU_DFID = "-"

    /** 酷狗设备 GUID，只需稳定，与渲染层一致 */
    private const val KUGOU_DEVICE_GUID = "splayer-next-kugou-device-mid"

    /** 酷狗网关 UA */
    private const val KUGOU_GATEWAY_UA = "Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi"

    /** 酷狗设备 MID，只取决于固定 GUID */
    private val kugouMid: String by lazy {
        BigInteger(md5Hex(KUGOU_DEVICE_GUID), 16).toString(10)
    }

    /** 咪咕取址接口 */
    private const val MIGU_LISTEN_URL =
        "https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/sub/listenSong.do"

    /** QQ 音乐未签名接口入口 */
    private const val QQ_API_URL = "https://u.y.qq.com/cgi-bin/musicu.fcg"

    /** URL 判定前缀 */
    private const val HTTP_PREFIX = "http"

    /** 移动端 UA，与渲染层 http.ts MOBILE_UA 一致 */
    private const val MOBILE_UA =
        "Mozilla/5.0 (Linux; U; Android 11.0.0; zh-cn; MI 11 Build/OPR1.170623.032) " +
            "AppleWebKit/534.30 (KHTML, like Gecko) Version/4.0 Mobile Safari/534.30"

    /** QQ 取址接口的浏览器 UA，与渲染层 QM_SONG_URL_HEADERS 一致 */
    private const val QQ_SONG_URL_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
            "Chrome/124.0.0.0 Safari/537.36"

    /** 一次 GET 请求的结果 */
    private data class HttpResult(
        /** 最终地址（302 跟随后） */
        val finalUrl: String,
        /** Content-Type */
        val contentType: String,
        /** 响应文本 */
        val text: String,
    )

    /** 解析出的播放地址 */
    internal data class ResolvedUrl(
        val url: String,
        /** 是否试听片段 */
        val trial: Boolean,
    )

    /**
     * 按曲目来源分发解析
     * @param context - 服务上下文
     * @param entry - 队列登记项
     * @param songLevel - 渲染层音质档位（hq/lossless 等）
     * @param neteaseLevel - 网易云官方 level 参数
     * @returns 播放地址，该来源无法原生解析时为 null
     */
    internal fun resolve(
        context: Context,
        entry: NativeQueueEntry,
        songLevel: String,
        neteaseLevel: String,
    ): ResolvedUrl? = runCatching {
        when (entry.source) {
            "netease" -> NeteaseTrackResolver.resolve(context, entry.songId, neteaseLevel)?.let {
                ResolvedUrl(it.url, it.trial)
            }
            "kugou" -> resolveKugou(entry.songId, entry.extId, entry.albumId, songLevel)
            "kuwo" -> resolveKuwo(entry.songId)
            "migu" -> resolveMigu(entry.songId, entry.contentId, entry.extId)
            "qqmusic" -> resolveQqMusic(entry.songId, entry.mediaMid, songLevel)
            "local" -> entry.localPath.takeIf { it.isNotEmpty() }?.let { ResolvedUrl(it, false) }
            else -> null
        }
    }.getOrElse {
        Log.w(TAG, "原生取址失败 source=${entry.source} songId=${entry.songId}: ${it.message}")
        null
    }

    /**
     * 酷狗取址：同一 hash 从偏好档位向下逐档请求 /v5/url
     * @param hash - 音频 hash
     * @param audioId - 音频 ID，缺失按 0 传
     * @param albumId - 专辑 ID，缺失按 0 传
     * @param songLevel - 渲染层音质档位
     * @returns 播放地址，全部档位落空时为 null
     */
    private fun resolveKugou(
        hash: String,
        audioId: String,
        albumId: String,
        songLevel: String,
    ): ResolvedUrl? {
        val cleanedHash = hash.lowercase()
        if (cleanedHash.isEmpty()) return null
        val preferred = KUGOU_QUALITY_MAP[songLevel] ?: "320"
        val chain = KUGOU_QUALITY_LEVELS
            .slice(0..KUGOU_QUALITY_LEVELS.indexOf(preferred))
            .reversed()
        var lastBody: JSONObject? = null
        for (quality in chain) {
            val body = kugouGatewayRequest(
                "/v5/url",
                JSONObject().apply {
                    put("album_id", albumId.toLongOrNull() ?: 0L)
                    put("area_code", 1)
                    put("hash", cleanedHash)
                    put("ssa_flag", "is_fromtrack")
                    put("version", 11430)
                    put("page_id", 151369488)
                    put("quality", quality)
                    put("album_audio_id", audioId.toLongOrNull() ?: 0L)
                    put("behavior", "play")
                    put("pid", 2)
                    put("cmd", 26)
                    put("pidversion", 3001)
                    put("IsFreePart", 0)
                    put("ppage_id", "463467626,350369493,788954147")
                    put("cdnBackup", 1)
                    put("module", "")
                    put("clientver", 11430)
                    put("key", kugouSignKey(cleanedHash))
                },
                mapOf("x-router" to "trackercdn.kugou.com"),
            ) ?: return null
            lastBody = body
            val urls = extractKugouUrls(body)
            if (urls.isNotEmpty() && body.optString("extName", "") != "mp4") {
                val restricted = body.optDouble("hash_offset", 0.0) != 0.0 ||
                    body.optInt("priv_status", 1) == 0
                return ResolvedUrl(urls.first(), restricted)
            }
        }
        val code = lastBody?.optInt("errcode", 500) ?: 500
        Log.w(TAG, "酷狗取址失败 code=$code")
        return null
    }

    /**
     * 取酷狗响应里的直链，主地址与备份地址都可能为空、单值或数组
     * @param response - /v5/url 响应体
     * @returns 可用的 http 直链列表
     */
    private fun extractKugouUrls(response: JSONObject): List<String> {
        val result = ArrayList<String>()
        for (key in listOf("url", "backup_url")) {
            when (val value = response.opt(key)) {
                is JSONArray -> for (index in 0 until value.length()) {
                    val item = value.optString(index, "")
                    if (item.isNotEmpty()) result.add(item)
                }
                is String -> if (value.isNotEmpty()) result.add(value)
            }
        }
        return result
    }

    /**
     * 发起一次带签名的酷狗网关请求
     * @param path - 网关相对路径
     * @param params - 业务查询参数
     * @param headers - 额外请求头
     * @returns 响应体，网络失败或错误码非 0 时为 null
     */
    private fun kugouGatewayRequest(
        path: String,
        params: JSONObject,
        headers: Map<String, String>,
    ): JSONObject? {
        val clienttime = System.currentTimeMillis() / 1000
        val requestParams = JSONObject().apply {
            put("dfid", KUGOU_DFID)
            put("mid", kugouMid)
            put("uuid", "-")
            put("appid", KUGOU_APPID)
            put("clientver", KUGOU_CLIENTVER)
            put("clienttime", clienttime)
            for (key in jsonKeys(params)) put(key, params.get(key))
        }
        requestParams.put("signature", kugouSignature(requestParams))
        val query = jsonKeys(requestParams).joinToString("&") { key ->
            "${URLEncoder.encode(key, "UTF-8")}=${URLEncoder.encode(requestParams.get(key).toString(), "UTF-8")}"
        }
        val text = httpGetText(
            "$KUGOU_GATEWAY_URL$path?$query",
            headers + mapOf(
                "User-Agent" to KUGOU_GATEWAY_UA,
                "dfid" to KUGOU_DFID,
                "clienttime" to clienttime.toString(),
                "mid" to kugouMid,
                "kg-rc" to "1",
                "kg-thash" to "5d816a0",
                "kg-rec" to "1",
                "kg-rf" to "B9EDA08A64250DEFFBCADDEE00F8F25F",
            ),
        ) ?: return null
        val body = runCatching { JSONObject(cleanKugouResponse(text)) }.getOrNull() ?: return null
        val code = body.optInt("error_code", body.optInt("errcode", body.optInt("err_code", 0)))
        return if (code == 0 || code == 200) body else null
    }

    /**
     * 酷狗 Android 接口签名：md5(salt + 按键名排序的 key=value 拼接 + salt)
     * @param params - 全部查询参数
     * @returns 32 位小写十六进制签名
     */
    private fun kugouSignature(params: JSONObject): String {
        val serialized = jsonKeys(params).sorted().joinToString("") { key ->
            "$key=${params.optString(key, "")}"
        }
        return md5Hex("$KUGOU_SIGN_SALT$serialized$KUGOU_SIGN_SALT")
    }

    /**
     * 计算取址接口的 key 参数
     * @param hash - 音频 hash
     * @returns 32 位小写十六进制签名
     */
    private fun kugouSignKey(hash: String): String =
        md5Hex("$hash$KUGOU_KEY_SALT$KUGOU_APPID$kugouMid$KUGOU_SIGN_USERID")

    /**
     * 去掉响应体首尾的酷狗标记注释
     * @param text - 原始响应文本
     * @returns 可解析的 JSON 文本
     */
    private fun cleanKugouResponse(text: String): String =
        text.trim()
            .removePrefix("<!--KG_TAG_RES_START-->")
            .removeSuffix("<!--KG_TAG_RES_END-->")

    /**
     * 酷狗取址直链
     * @param rid - 歌曲 rid，带 MUSIC_ 前缀的写法一并剥掉
     * @returns 播放地址，接口拒绝时为 null
     */
    private fun resolveKuwo(rid: String): ResolvedUrl? {
        val cleaned = rid.removePrefix("MUSIC_")
        if (cleaned.isEmpty()) return null
        val text = httpGetText(
            "https://antiserver.kuwo.cn/anti.s?type=convert_url&format=mp3&response=url&rid=$cleaned",
        ) ?: return null
        val url = text.trim()
        return if (url.startsWith(HTTP_PREFIX)) ResolvedUrl(url, false) else null
    }

    /**
     * 咪咕取址：listenSong.do 以 302 给出带签名的音频直链
     * @param songId - 歌曲 ID
     * @param contentId - 内容 ID
     * @param copyrightId - 版权 ID
     * @returns 播放地址，参数缺失或直链不可用时为 null
     */
    private fun resolveMigu(songId: String, contentId: String, copyrightId: String): ResolvedUrl? {
        if (songId.isEmpty() || contentId.isEmpty() || copyrightId.isEmpty()) return null
        val query = buildQuery(
            mapOf(
                "netType" to "00",
                "ua" to "Android_migu",
                "version" to "6.9.7",
                "channel" to "0146921",
                "cpid" to "0146921",
                "contentType" to "2",
                "resourceType" to "2",
                "toneFlag" to "PQ",
                "contentId" to contentId,
                "copyrightId" to copyrightId,
                "songId" to songId,
            ),
        )
        val result = httpGet(
            "$MIGU_LISTEN_URL?$query",
            mapOf(
                "User-Agent" to MOBILE_UA,
                "Range" to "bytes=0-0",
                "Accept" to "audio/*",
            ),
        ) ?: return null
        val url = result.finalUrl.trim()
        val contentType = result.contentType.lowercase()
        if (!url.startsWith(HTTP_PREFIX)) return null
        if (contentType.contains("json") || contentType.contains("html") ||
            contentType.startsWith("text/")
        ) {
            return null
        }
        return ResolvedUrl(url, false)
    }

    /**
     * QQ 音乐取址：UrlGetVkey 按 filename 逐档查询
     * @param mid - songmid
     * @param mediaMid - mediaMid，缺失时按 mid 拼接
     * @param songLevel - 渲染层音质档位
     * @returns 播放地址，全部档位拿不到 purl 时为 null
     */
    private fun resolveQqMusic(mid: String, mediaMid: String, songLevel: String): ResolvedUrl? {
        val cleanedMid = mid.trim()
        if (cleanedMid.isEmpty()) return null
        val fileBase = mediaMid.trim().ifEmpty { "$cleanedMid$cleanedMid" }
        val candidates = listOf(
            listOf("AI00", ".flac", "hi-res"),
            listOf("F000", ".flac", "lossless"),
            listOf("M800", ".mp3", "hq"),
            listOf("M500", ".mp3", "sq"),
            listOf("C400", ".m4a", "lq"),
        )
        val startIndex = candidates.indexOfFirst { it[2] == songLevel }
            .takeIf { it >= 0 } ?: candidates.indexOfFirst { it[2] == "hq" }
        val chain = if (startIndex >= 0) candidates.drop(startIndex) else candidates
        val filenames = chain.map { "${it[0]}$fileBase${it[1]}" }
        val body = JSONObject().apply {
            put(
                "comm",
                JSONObject()
                    .put("uin", "")
                    .put("format", "json")
                    .put("ct", 24)
                    .put("cv", 4747474)
                    .put("platform", "yqq.json")
                    .put("chid", "0")
                    .put("g_tk", 5381)
                    .put("g_tk_new_20200303", 5381)
                    .put("inCharset", "utf-8")
                    .put("outCharset", "utf-8")
                    .put("notice", 0)
                    .put("needNewCode", 1),
            )
            put(
                "req_0",
                JSONObject()
                    .put("module", "music.vkey.GetVkey")
                    .put("method", "UrlGetVkey")
                    .put(
                        "param",
                        JSONObject()
                            .put("guid", md5Hex("${cleanedMid}${System.currentTimeMillis()}"))
                            .put("songmid", JSONArray(filenames.map { cleanedMid }))
                            .put("filename", JSONArray(filenames))
                            .put("songtype", JSONArray(filenames.map { 0 }))
                            .put("uin", "")
                            .put("ctx", 0),
                    ),
            )
        }
        val text = httpPostJson(
            QQ_API_URL,
            body.toString(),
            mapOf(
                "Content-Type" to "application/json",
                "Referer" to "https://y.qq.com/",
                "Origin" to "https://y.qq.com",
                "User-Agent" to QQ_SONG_URL_UA,
            ),
        ) ?: return null
        val parsed = runCatching { JSONObject(text) }.getOrNull() ?: return null
        if (parsed.optInt("code", -1) != 0) return null
        val req = parsed.optJSONObject("req_0") ?: return null
        if (req.optInt("code", -1) != 0) return null
        val data = req.optJSONObject("data") ?: return null
        val infos = data.optJSONArray("midurlinfo") ?: return null
        val sip = run {
            val sips = data.optJSONArray("sip")
            var found = ""
            if (sips != null) {
                for (index in 0 until sips.length()) {
                    val item = sips.optString(index, "")
                    if (item.startsWith(HTTP_PREFIX)) {
                        found = item.replace("http:", "https:")
                        break
                    }
                }
            }
            found.ifEmpty { "https://isure.stream.qqmusic.qq.com/" }
        }
        for (candidate in chain) {
            val filename = "${candidate[0]}$fileBase${candidate[1]}"
            for (index in 0 until infos.length()) {
                val info = infos.optJSONObject(index) ?: continue
                if (info.optString("filename", "") != filename) continue
                val purl = info.optString("purl", "")
                if (purl.isEmpty()) continue
                val url = if (purl.startsWith(HTTP_PREFIX)) {
                    purl
                } else {
                    "${sip.trimEnd('/')}/${purl.trimStart('/')}"
                }
                return ResolvedUrl(url, false)
            }
        }
        return null
    }

    /**
     * 列出 JSONObject 的键
     * @param obj - 目标对象
     * @returns 键名列表
     */
    private fun jsonKeys(obj: JSONObject): List<String> {
        val keys = ArrayList<String>()
        val iterator = obj.keys()
        while (iterator.hasNext()) keys.add(iterator.next())
        return keys
    }

    /**
     * 拼接查询串，空值跳过，与渲染层 buildQuery 一致
     * @param params - 查询参数
     * @returns 已编码的查询串
     */
    private fun buildQuery(params: Map<String, String>): String =
        params.entries
            .filter { it.value.isNotEmpty() }
            .joinToString("&") { (key, value) ->
                "$key=${URLEncoder.encode(value, "UTF-8")}"
            }

    /**
     * 发起 GET 请求并返回完整结果
     * @param url - 目标地址
     * @param headers - 额外请求头
     * @returns 最终地址、Content-Type 与响应文本，网络失败时为 null
     */
    private fun httpGet(url: String, headers: Map<String, String> = emptyMap()): HttpResult? {
        val plugin = SplayerHttpPlugin.shared ?: return null
        val builder = Request.Builder().url(url)
        for ((key, value) in headers) builder.header(key, value)
        val client = plugin.requestClient().newBuilder()
            .callTimeout(REQUEST_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .build()
        return runCatching {
            client.newCall(builder.build()).execute().use { response ->
                HttpResult(
                    finalUrl = response.request.url.toString(),
                    contentType = response.header("Content-Type") ?: "",
                    text = response.body?.string().orEmpty(),
                )
            }
        }.getOrNull()
    }

    /**
     * 发起 GET 请求并只取响应文本
     * @param url - 目标地址
     * @param headers - 额外请求头
     * @returns 响应文本，网络失败时为 null
     */
    private fun httpGetText(url: String, headers: Map<String, String> = emptyMap()): String? {
        val result = httpGet(url, headers) ?: return null
        return result.text.ifEmpty { null }
    }

    /**
     * 发起 POST JSON 请求
     * @param url - 目标地址
     * @param body - JSON 请求体
     * @param headers - 请求头
     * @returns 响应文本，网络失败时为 null
     */
    private fun httpPostJson(url: String, body: String, headers: Map<String, String>): String? {
        val plugin = SplayerHttpPlugin.shared ?: return null
        val builder = Request.Builder().url(url)
        for ((key, value) in headers) builder.header(key, value)
        builder.post(body.toRequestBody("application/json".toMediaType()))
        val client = plugin.requestClient().newBuilder()
            .callTimeout(REQUEST_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .build()
        return runCatching {
            client.newCall(builder.build()).execute().use { response ->
                response.body?.string().orEmpty()
            }
        }.getOrNull()
    }

    /**
     * 计算十六进制 MD5
     * @param text - 原文
     * @returns 小写十六进制摘要
     */
    private fun md5Hex(text: String): String =
        MessageDigest.getInstance("MD5")
            .digest(text.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
}
