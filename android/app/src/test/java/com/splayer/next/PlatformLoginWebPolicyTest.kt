package com.splayer.next

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 网易云网页登录的官方域校验、视口与页面状态脚本单测
 */
class PlatformLoginWebPolicyTest {
    private val netease = requireNotNull(PlatformLoginConfig.get("netease"))
    private val nonce = "0123456789abcdef0123456789abcdef"

    /** 仅提供网易云固定登录配置，未知平台不可获取 */
    @Test
    fun onlyOfficialLoginConfigIsAvailable() {
        assertEquals("netease", netease.id)
        assertEquals("网易云音乐", netease.label)
        assertEquals("music.163.com", netease.baseDomain)
        assertEquals(listOf("*.music.163.com"), netease.allowedHosts)
        assertEquals(listOf("163.com"), netease.legacyBaseDomains)
        assertEquals("https://music.163.com/login?targetUrl=%2Fdiscover", netease.loginUrl)
        assertNull(PlatformLoginConfig.get("unknown"))
    }

    /** 只允许 music.163.com 及其子域，拒绝同属 163.com 的其他业务域、相似后缀、降级协议和脚本地址 */
    @Test
    fun allowedUrlsAreLimitedToOfficialNeteaseHosts() {
        val allowed = listOf(
            "https://music.163.com/",
            "https://music.163.com/login?targetUrl=%2Fdiscover",
            "https://y.music.163.com/",
            "https://interface.music.163.com/weapi",
            "https://music.163.com:443/",
        )
        allowed.forEach { url ->
            assertTrue(url, PlatformLoginWebPolicy.isAllowedUrl(netease, url))
        }
        val rejected = listOf(
            "",
            "about:blank",
            "javascript:alert(1)",
            "http://music.163.com/",
            "https://163.com/",
            "https://login.163.com/",
            "https://passport.163.com/",
            "https://music.163.com.evil.example/",
            "https://evil163.com/",
            "https://music.163.com@evil.example/",
            "https://user@music.163.com/",
            "https://music.163.com:8443/",
            "https://music.163.com./",
            "https://music.163.com\\@evil.example/",
        )
        rejected.forEach { url ->
            assertFalse(url, PlatformLoginWebPolicy.isAllowedUrl(netease, url))
        }
    }

    /** 成功页只接受网易云音乐官方主机，网易云其他子域不算完成 */
    @Test
    fun successPagesRequireOfficialMusicHosts() {
        assertTrue(PlatformLoginWebPolicy.isSuccessPage(netease, "https://music.163.com/"))
        assertTrue(PlatformLoginWebPolicy.isSuccessPage(netease, "https://y.music.163.com/"))
        assertTrue(PlatformLoginWebPolicy.isSuccessPage(netease, "https://music.163.com/#/discover"))
        assertFalse(PlatformLoginWebPolicy.isSuccessPage(netease, "https://login.163.com/"))
        assertFalse(PlatformLoginWebPolicy.isSuccessPage(netease, "http://music.163.com/"))
        assertFalse(PlatformLoginWebPolicy.isSuccessPage(netease, "https://music.163.com.evil.example/"))
    }

    /** 来源必须是无路径、无凭据的标准 HTTPS 来源，并属于官方域规则 */
    @Test
    fun officialOriginsAcceptConfiguredSubdomainsAndRejectLookalikes() {
        val allowed = listOf(
            "https://music.163.com",
            "https://y.music.163.com",
            "https://interface.music.163.com",
            "https://MUSIC.163.COM:443",
            "https://music.163.com/",
        )
        allowed.forEach { origin ->
            assertTrue(origin, PlatformLoginWebPolicy.isAllowedOrigin(netease, origin))
        }
        val rejected = listOf(
            "",
            " ",
            "http://music.163.com",
            "https://163.com",
            "https://login.163.com",
            "https://passport.163.com",
            "https://music.163.com.evil.example",
            "https://evil163.com",
            "https://music.163.com@evil.example",
            "https://user@music.163.com",
            "https://music.163.com:8443",
            "https://music.163.com/login",
            "https://music.163.com/?from=login",
            "https://music.163.com/#login",
            "https://music.163.com./",
            "https://music.163.com\\@evil.example",
            "market://details?id=example",
            "javascript:alert(1)",
        )
        rejected.forEach { origin ->
            assertFalse(origin, PlatformLoginWebPolicy.isAllowedOrigin(netease, origin))
        }
    }

    /** 来源规则包含网易云根域与通配域，不把裸通配符交给 AndroidX */
    @Test
    fun originRulesCoverApexAndSubdomainsForNetease() {
        val rules = PlatformLoginWebPolicy.allowedOriginRules(netease)
        assertEquals(setOf("https://music.163.com", "https://*.music.163.com"), rules)
        assertFalse(rules.contains("https://*"))
    }

    /** 旧版 163.com 基础域的持久 cookie 要迁到收窄后的 music.163.com */
    @Test
    fun legacyBaseDomainMapsToCurrentMusicDomain() {
        assertEquals(mapOf("163.com" to "music.163.com"), PlatformLoginConfig.legacyDomainMappings())
    }

    /** 网易云保持移动站默认视口，无需弹窗适配或统一主题遮罩 */
    @Test
    fun neteaseUsesOriginalMobileViewportWithoutThemeOverride() {
        assertFalse(netease.desktopUserAgent)
        assertTrue(netease.phoneLayoutHosts.isEmpty())
        assertFalse(PlatformLoginWebPolicy.usesDesktopPhoneLayout(netease, netease.loginUrl))
        assertFalse(PlatformLoginWebPolicy.shouldAdaptPopup(netease, netease.loginUrl))
        assertFalse(PlatformLoginWebPolicy.requiresThemeCover(netease))
    }

    /** 页面状态脚本只检查 MUSIC_U，并绑定每次登录会话的随机数 */
    @Test
    fun neteaseStatusScriptOnlyReportsOfficialPageState() {
        val status = PlatformLoginScripts.statusScript("netease", nonce)
        assertTrue(status.contains("var PLATFORM = \"netease\";"))
        assertTrue(status.contains("var NONCE = \"$nonce\";"))
        assertTrue(status.contains("return !!c.MUSIC_U;"))
        assertTrue(status.contains("notify(\"returning\", \"completed\")"))
        assertTrue(status.contains("setInterval(checkReturn, 600)"))
        assertFalse(status.contains("__SPLAYER_PAGE_NONCE__"))
        assertFalse(status.contains("cookie=", ignoreCase = true))
        assertEquals("", PlatformLoginScripts.statusScript("unknown", nonce))
    }

    /** 网易云没有额外的文档起始或主题脚本，旧参数校验保持不变 */
    @Test
    fun neteaseRequiresNoThemeOrIframeScripts() {
        assertEquals("", PlatformLoginScripts.forPlatform("netease", nonce))
        assertEquals("", PlatformLoginScripts.documentStartScript("netease", nonce))
        assertEquals(emptySet<String>(), PlatformLoginScripts.documentStartOrigins("netease"))
        assertEquals("", PlatformLoginScripts.forPlatform("unknown", nonce))
        assertNotNull(PlatformLoginScripts.statusScript("netease", nonce))
    }

    /** 状态脚本必须使用原生生成的合法会话随机数 */
    @Test
    fun statusScriptRejectsInvalidNonce() {
        listOf("", "abc", nonce.uppercase(), "$nonce\n", "__SPLAYER_PAGE_NONCE__").forEach { invalid ->
            var rejected = false
            try {
                PlatformLoginScripts.statusScript("netease", invalid)
            } catch (_: IllegalArgumentException) {
                rejected = true
            }
            assertTrue(invalid, rejected)
        }
    }
}
