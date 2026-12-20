package com.splayer.next

import android.content.Context
import android.net.Uri
import android.webkit.CookieManager

/**
 * 官方网页登录所需的平台域与入口
 * @param id - 平台标识
 * @param label - 页面标题
 * @param baseDomain - 持久 cookie 罐使用的平台基础域
 * @param loginUrl - 官方登录入口
 * @param cookieUrls - 收集与清理会话 cookie 的官方页面
 * @param desktopUserAgent - 是否使用桌面浏览器 UA 以获取官方登录入口
 * @param allowedHosts - 登录及第三方授权允许加载的官方主机
 * @param successHosts - 可回传凭据的登录成功主机
 * @param phoneLayoutHosts - 运行官方弹窗适配或统一登录主题的主页主机
 * @param legacyBaseDomains - 旧版本使用过的基础域，读取持久 cookie 时迁移到 baseDomain
 */
data class PlatformLoginSpec(
    val id: String,
    val label: String,
    val baseDomain: String,
    val loginUrl: String,
    val cookieUrls: List<String>,
    val desktopUserAgent: Boolean = false,
    val allowedHosts: List<String> = listOf("*.${baseDomain}"),
    val successHosts: List<String> = allowedHosts,
    val phoneLayoutHosts: List<String> = emptyList(),
    val legacyBaseDomains: List<String> = emptyList(),
)

/** 平台网页登录的固定官方域，不接受渲染层传入的任意地址 */
object PlatformLoginConfig {
    private val specs = mapOf(
        "netease" to PlatformLoginSpec(
            id = "netease",
            label = "网易云音乐",
            baseDomain = "music.163.com",
            loginUrl = "https://music.163.com/login?targetUrl=%2Fdiscover",
            cookieUrls = listOf(
                "https://music.163.com/",
                "https://music.163.com/weapi",
                "https://music.163.com/discover",
            ),
            allowedHosts = listOf("*.music.163.com"),
            successHosts = listOf("music.163.com", "y.music.163.com"),
            legacyBaseDomains = listOf("163.com"),
        ),
    )

    /**
     * 按平台标识取固定配置
     * @param platform - 平台标识
     * @returns 配置，不支持时为 null
     */
    fun get(platform: String): PlatformLoginSpec? = specs[platform]

    /**
     * 旧版本平台基础域到当前基础域的迁移映射
     *
     * 基础域收窄后，持久罐里挂在旧域上的登录 cookie 需要迁移到新域才能继续按域读取和清理
     * @returns 旧基础域到当前基础域的映射，键值均为小写
     */
    fun legacyDomainMappings(): Map<String, String> =
        specs.values
            .flatMap { spec ->
                spec.legacyBaseDomains.map { legacy ->
                    legacy.lowercase() to spec.baseDomain.lowercase()
                }
            }
            .toMap()

    /**
     * 判断地址是否属于目标平台官方域
     * @param spec - 平台配置
     * @param url - 待校验地址
     * @returns 是否为官方 HTTPS 地址
     */
    fun isOfficialUrl(spec: PlatformLoginSpec, url: String): Boolean {
        return PlatformLoginWebPolicy.isAllowedUrl(spec, url)
    }
}

/** 只读写目标平台官方域内的系统 WebView cookie */
object PlatformWebCookies {
    private const val EXPIRED = "Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT"

    /**
     * 解析 CookieManager 返回的名值串
     * @param raw - 分号分隔的 cookie
     * @param target - 写入结果的有序表
     */
    private fun collect(raw: String?, target: LinkedHashMap<String, String>) {
        raw.orEmpty().split(';').forEach { item ->
            val pair = item.trim()
            val separator = pair.indexOf('=')
            if (separator <= 0) return@forEach
            val name = pair.substring(0, separator).trim()
            val value = pair.substring(separator + 1).trim()
            if (name.isNotEmpty() && value.isNotEmpty()) target[name] = value
        }
    }

    /**
     * 读取目标平台各官方域上的会话 cookie
     * @param platform - 平台标识
     * @returns 合并后的 cookie 串，无登录态时为空串
     */
    fun read(platform: String): String {
        val spec = PlatformLoginConfig.get(platform) ?: return ""
        val manager = CookieManager.getInstance()
        val cookies = LinkedHashMap<String, String>()
        spec.cookieUrls.forEach { url -> collect(manager.getCookie(url), cookies) }
        return cookies.entries.joinToString("; ") { "${it.key}=${it.value}" }
    }

    /**
     * 仅让目标平台的官方 cookie 过期
     *
     * CookieManager 没有按域删除的接口，也不能清空全部（会连带拔掉其他平台和应用的登录态）。
     * 这里从已配置官方地址逐项取出 cookie 名，再在宿主域、当前基础域、历史基础域和页面路径上写过期指令
     * @param platform - 平台标识
     */
    fun clear(platform: String) {
        val spec = PlatformLoginConfig.get(platform) ?: return
        val manager = CookieManager.getInstance()
        val names = LinkedHashSet<String>()
        val paths = LinkedHashSet<String>()
        val domainScopes = linkedSetOf(spec.baseDomain)
        domainScopes.addAll(spec.legacyBaseDomains)
        paths.add("/")
        spec.cookieUrls.forEach { url ->
            val raw = manager.getCookie(url).orEmpty()
            raw.split(';').forEach { item ->
                val name = item.substringBefore('=', "").trim()
                if (name.isNotEmpty()) names.add(name)
            }
            val path = Uri.parse(url).path.orEmpty()
            if (path.isNotEmpty() && path != "/") {
                var current = path.trimEnd('/')
                while (current.isNotEmpty()) {
                    paths.add(current)
                    paths.add("$current/")
                    current = current.substringBeforeLast('/', "")
                }
            }
        }
        names.forEach { name ->
            spec.cookieUrls.forEach { url ->
                val host = Uri.parse(url).host ?: return@forEach
                paths.forEach { path ->
                    val attributes = "Path=$path; $EXPIRED"
                    val targets = linkedSetOf(
                        url,
                        "https://$host$path",
                        "https://${spec.baseDomain}$path",
                    )
                    targets.forEach { target ->
                        try {
                            manager.setCookie(target, "$name=; $attributes")
                            manager.setCookie(target, "$name=; Domain=$host; $attributes")
                            domainScopes.forEach { domain ->
                                manager.setCookie(
                                    target,
                                    "$name=; Domain=.$domain; $attributes",
                                )
                            }
                        } catch (_: IllegalArgumentException) {
                            // 非法 cookie 名由浏览器忽略，不应中断其他会话清理
                        }
                    }
                }
            }
        }
        manager.flush()
    }

    /**
     * 清理平台网页在 WebView 中的辅助存储，同时保留其他平台数据
     * @param context - 应用上下文
     * @param platform - 平台标识
     */
    fun clearStorage(context: Context, platform: String) {
        val spec = PlatformLoginConfig.get(platform) ?: return
        spec.cookieUrls.forEach { url ->
            try {
                android.webkit.WebStorage.getInstance().deleteOrigin(url)
            } catch (_: IllegalArgumentException) {
                // 未写入过存储的 origin 无需处理
            }
        }
    }
}
