package com.splayer.next

import java.net.URI

/**
 * 官方网页登录的地址校验、成功页判定与视口选择
 *
 * 只接受各平台显式配置的官方 HTTPS 地址，避免登录页内的跳转把 WebView 带到外部站点或拉起其他 App
 */
object PlatformLoginWebPolicy {
    /** 仅由 WebView 内部处理的脚本地址 */
    private const val JAVASCRIPT_PREFIX = "javascript:"

    /** 公开页面允许的空地址 */
    private const val ABOUT_BLANK = "about:blank"

    /**
     * 判断地址是否是 WebView 内部占位或脚本地址
     * @param url - 待校验地址
     * @returns 是否为 about:blank 或 javascript: 地址
     */
    fun isInternalUrl(url: String): Boolean {
        val normalized = url.trim().lowercase()
        return normalized == ABOUT_BLANK || normalized.startsWith(JAVASCRIPT_PREFIX)
    }

    /**
     * 解析 HTTPS 地址的主机
     *
     * 拒绝带用户信息、非默认端口、尾随点或转义字符的地址，防止主机校验与实际连接目标不一致
     * @param url - 待解析地址
     * @returns 规范化的小写主机名，非法时为 null
     */
    private fun parseHttpsHost(url: String): String? {
        if (url.isEmpty() || url.any { it.isWhitespace() || it == '\\' }) return null
        val uri = try {
            URI(url)
        } catch (_: Exception) {
            return null
        }
        if (!uri.isAbsolute || !uri.scheme.equals("https", ignoreCase = true)) return null
        if (uri.rawUserInfo != null || uri.rawFragment?.contains('@') == true) return null
        if (uri.port != -1 && uri.port != 443) return null
        val host = uri.host?.lowercase() ?: return null
        if (host.isEmpty() || host.endsWith(".") || host.any { it.isWhitespace() }) return null
        return host
    }

    /**
     * 判断主机是否命中官方域规则
     * @param host - 已规范化的小写主机
     * @param rule - 精确主机或带 *. 的官方根域
     * @returns 是否命中
     */
    private fun matchesHost(host: String, rule: String): Boolean {
        val normalized = rule.lowercase()
        if (!normalized.startsWith("*.")) return host == normalized
        val suffix = normalized.substring(1)
        val root = normalized.substring(2)
        return host == root || host.endsWith(suffix)
    }

    /**
     * 判断主机是否命中任一规则
     * @param host - 已规范化的小写主机
     * @param rules - 精确主机或带 *. 的官方根域列表
     * @returns 是否命中任一规则
     */
    private fun matchesAny(host: String, rules: List<String>): Boolean =
        rules.any { matchesHost(host, it) }

    /**
     * 判断地址是否属于目标平台允许的官方 HTTPS 域
     * @param spec - 平台配置
     * @param url - 待校验地址
     * @returns 是否允许在当前平台 WebView 中加载
     */
    fun isAllowedUrl(spec: PlatformLoginSpec, url: String): Boolean {
        if (isInternalUrl(url)) return false
        val host = parseHttpsHost(url.trim()) ?: return false
        return matchesAny(host, spec.allowedHosts)
    }

    /**
     * 判断页面是否已回到可回传凭据的平台域
     * @param spec - 平台配置
     * @param url - 当前主帧地址
     * @returns 是否为官方成功域地址
     */
    fun isSuccessPage(spec: PlatformLoginSpec, url: String): Boolean {
        if (!isAllowedUrl(spec, url)) return false
        val host = parseHttpsHost(url.trim()) ?: return false
        return matchesAny(host, spec.successHosts)
    }

    /**
     * 判断当前主帧是否使用桌面 UA 配套的手机宽度视口
     *
     * QQ 音乐与酷狗的桌面页面只有按 CSS 像素排版才能出现可读的官方登录弹窗，不能缩成整页 980px 桌面视图
     * @param spec - 平台配置
     * @param url - 当前主帧地址
     * @returns 是否使用不缩放的手机宽度布局
     */
    fun usesDesktopPhoneLayout(spec: PlatformLoginSpec, url: String): Boolean =
        spec.desktopUserAgent && isAllowedUrl(spec, url)

    /**
     * 判断是否在页面上运行官方弹窗的手机宽度适配
     * @param spec - 平台配置
     * @param url - 当前主帧地址
     * @returns 是否为已实测需要适配的桌面首页
     */
    fun shouldAdaptPopup(spec: PlatformLoginSpec, url: String): Boolean {
        if (!spec.desktopUserAgent || !isAllowedUrl(spec, url)) return false
        val host = parseHttpsHost(url.trim()) ?: return false
        return matchesAny(host, spec.phoneLayoutHosts)
    }
}
