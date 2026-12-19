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
     * 判断地址是否为官方页面内显式允许的风控 iframe
     *
     * 只允许精确主机的 HTTPS 地址内嵌加载，主帧导航仍必须通过官方白名单
     * @param spec - 平台配置
     * @param url - 待校验的子帧地址
     * @returns 是否允许作为官方登录页的子帧加载
     */
    fun isAllowedEmbeddedUrl(spec: PlatformLoginSpec, url: String): Boolean {
        if (isAllowedUrl(spec, url)) return true
        val host = parseHttpsHost(url.trim()) ?: return false
        return matchesAny(host, spec.trustedFrameHosts)
    }

    /**
     * 判断被拒绝的导航是否应改变官方登录页的主状态
     * @param spec - 平台配置
     * @param url - 被拒绝的导航地址
     * @param mainFrame - 是否为主帧导航
     * @returns 仅真正被拒绝的主帧导航返回 true
     */
    fun isBlockingMainNavigation(spec: PlatformLoginSpec, url: String, mainFrame: Boolean): Boolean =
        mainFrame && !isInternalUrl(url) && !isAllowedUrl(spec, url)

    /**
     * 判断页面消息来源是否是官方域的纯来源值
     *
     * 来源不能携带路径、查询、用户信息或非默认端口，避免把页面脚本可伪造的字段当成官方来源
     * @param spec - 平台配置
     * @param origin - WebView 报告或当前地址提取出的来源
     * @returns 是否是官方 HTTPS 来源
     */
    fun isAllowedOrigin(spec: PlatformLoginSpec, origin: String): Boolean {
        val normalized = origin.trim()
        if (normalized.isEmpty()) return false
        val uri = try {
            URI(normalized)
        } catch (_: Exception) {
            return false
        }
        if (!uri.isAbsolute || !uri.scheme.equals("https", ignoreCase = true)) return false
        if (uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null) return false
        val path = uri.rawPath
        if (!path.isNullOrEmpty() && path != "/") return false
        val host = parseHttpsHost(normalized) ?: return false
        return matchesAny(host, spec.allowedHosts)
    }

    /**
     * 生成 AndroidX WebView 监听与文档起始脚本使用的官方来源规则
     * @param spec - 平台配置
     * @returns HTTPS 精确域及根域通配规则的集合
     */
    fun allowedOriginRules(spec: PlatformLoginSpec): Set<String> {
        val rules = linkedSetOf<String>()
        spec.allowedHosts.forEach { raw ->
            val normalized = raw.trim().lowercase()
            if (normalized.startsWith("*.") && normalized.length > 2) {
                val root = normalized.substring(2)
                rules.add("https://$root")
                rules.add("https://$normalized")
            } else if (normalized.isNotEmpty() && !normalized.contains('*')) {
                rules.add("https://$normalized")
            }
        }
        return rules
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
     * 判断是否在页面上运行官方弹窗适配或统一主题
     * @param spec - 平台配置
     * @param url - 当前主帧地址
     * @returns 是否为已实测需要适配或统一主题的官方首页
     */
    fun shouldAdaptPopup(spec: PlatformLoginSpec, url: String): Boolean {
        if (!isAllowedUrl(spec, url)) return false
        val host = parseHttpsHost(url.trim()) ?: return false
        return matchesAny(host, spec.phoneLayoutHosts)
    }

    /**
     * 判断平台是否由顶层统一主题接管，需要在不透明首帧遮罩后等待脚本就绪
     * @param spec - 平台配置
     * @returns 是否使用首帧遮罩
     */
    fun requiresThemeCover(spec: PlatformLoginSpec): Boolean =
        spec.id == "qqmusic" || spec.id == "kugou" || spec.id == "migu"

    /**
     * 判断酷狗官方登录 iframe 是否已回到成功回调页
     *
     * 官方脚本只在 iframe 内跳转到 staticssl.kugou.com 的回调页并写入 cookie，主帧仍停留在门户页
     * @param spec - 平台配置
     * @param url - 即将加载的 iframe 地址
     * @returns 是否为官方登录成功回调地址
     */
    fun isKugouLoginReturn(spec: PlatformLoginSpec, url: String): Boolean {
        if (spec.id != "kugou" || !isSuccessPage(spec, url)) return false
        val normalized = url.trim()
        if (parseHttpsHost(normalized) != "staticssl.kugou.com") return false
        val path = try {
            URI(normalized).path.orEmpty()
        } catch (_: Exception) {
            return false
        }
        return path == "/common/html/login/regok.html"
    }
}
