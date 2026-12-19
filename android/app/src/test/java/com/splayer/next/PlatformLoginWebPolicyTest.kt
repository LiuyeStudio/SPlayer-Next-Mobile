package com.splayer.next

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 官方登录白名单、成功域和桌面手机视口的纯逻辑单测
 */
class PlatformLoginWebPolicyTest {
    private val platforms = listOf("netease", "qqmusic", "kugou", "kuwo", "migu")

    /** 每个平台的入口、cookie 域和成功域都必须落在自身的显式白名单中 */
    @Test
    fun configuredEndpointsStayInsideEachPlatformAllowlist() {
        platforms.forEach { id ->
            val spec = PlatformLoginConfig.get(id) ?: error("missing $id")
            assertTrue(id, PlatformLoginWebPolicy.isAllowedUrl(spec, spec.loginUrl))
            assertTrue(id, spec.cookieUrls.isNotEmpty())
            spec.cookieUrls.forEach { url ->
                assertTrue("$id $url", PlatformLoginWebPolicy.isAllowedUrl(spec, url))
            }
            spec.successHosts.forEach { host ->
                assertTrue(id, PlatformLoginWebPolicy.isAllowedUrl(spec, "https://${host.removePrefix("*.")}/"))
            }
        }
    }

    /** QQ 的微信扫码 iframe 只对 QQ 音乐开放，其他平台不能借用这个第三方授权域 */
    @Test
    fun qqWechatAuthorizationIsAllowedOnlyForQQMusic() {
        val qq = PlatformLoginConfig.get("qqmusic")!!
        val wechat = "https://open.weixin.qq.com/connect/qrconnect?appid=wx48db31d50e334801"
        assertTrue(PlatformLoginWebPolicy.isAllowedUrl(qq, wechat))
        assertFalse(PlatformLoginWebPolicy.isAllowedUrl(qq, "https://open.weixin.qq.com.evil.example/connect"))
        platforms.filter { it != "qqmusic" }.forEach { id ->
            val spec = PlatformLoginConfig.get(id)!!
            assertFalse(id, PlatformLoginWebPolicy.isAllowedUrl(spec, wechat))
        }
    }

    /** 外观相近的域名、用户信息、非 HTTPS 与自定义协议都不能绕过精确主机校验 */
    @Test
    fun rejectsLookalikeHostsCustomSchemesAndInsecureOrigins() {
        val qq = PlatformLoginConfig.get("qqmusic")!!
        val rejected = listOf(
            "http://y.qq.com/",
            "https://evilqq.com/",
            "https://qq.com.evil.example/",
            "https://y.qq.com.evil.example/",
            "https://y.qq.com@evil.example/",
            "https://user@y.qq.com/",
            "https://y.qq.com:8443/",
            "https://y.qq.com./",
            "https://y.qq.com\\@evil.example/",
            "//y.qq.com/",
            "https://evil.example/?next=https://y.qq.com/",
            "mqqapi://music/play",
            "weixin://dl/business/",
            "intent://y.qq.com/#Intent;scheme=https;end",
            "file:///sdcard/login.html",
            "content://com.example/login",
            "data:text/html,<title>login</title>",
            "blob:https://y.qq.com/id",
            "about:blank",
            "javascript:window.open('https://y.qq.com/')",
            "",
        )
        rejected.forEach { url ->
            assertFalse(url, PlatformLoginWebPolicy.isAllowedUrl(qq, url))
            assertFalse(url, PlatformLoginConfig.isOfficialUrl(qq, url))
        }
        assertTrue(PlatformLoginWebPolicy.isAllowedUrl(qq, "https://Y.QQ.COM/"))
        assertTrue(PlatformLoginWebPolicy.isAllowedUrl(qq, "https://y.qq.com:443/"))
        assertTrue(PlatformLoginWebPolicy.isAllowedUrl(qq, "https://graph.qq.com/connect"))
        assertTrue(PlatformLoginWebPolicy.isInternalUrl("about:blank"))
        assertTrue(PlatformLoginWebPolicy.isInternalUrl(" JavaScript:void(0) "))
    }

    /** 成功域只包括平台业务页，第三方授权和登录子域不能仅凭旧 cookie 触发完成 */
    @Test
    fun successHostsExcludeAuthorizationPages() {
        val netease = PlatformLoginConfig.get("netease")!!
        assertTrue(PlatformLoginWebPolicy.isSuccessPage(netease, "https://y.music.163.com/m/login"))
        assertTrue(PlatformLoginWebPolicy.isSuccessPage(netease, "https://music.163.com/discover"))
        assertFalse(PlatformLoginWebPolicy.isSuccessPage(netease, "https://interface.music.163.com/"))
        val qq = PlatformLoginConfig.get("qqmusic")!!
        assertTrue(PlatformLoginWebPolicy.isSuccessPage(qq, "https://y.qq.com/portal/wx_redirect.html"))
        assertFalse(PlatformLoginWebPolicy.isSuccessPage(qq, "https://graph.qq.com/oauth/show"))
        assertFalse(PlatformLoginWebPolicy.isSuccessPage(qq, "https://open.weixin.qq.com/connect"))
        val kugou = PlatformLoginConfig.get("kugou")!!
        assertTrue(PlatformLoginWebPolicy.isSuccessPage(kugou, "https://www.kugou.com/"))
        assertTrue(PlatformLoginWebPolicy.isSuccessPage(kugou, "https://staticssl.kugou.com/common/html/login/regok.html"))
        assertFalse(PlatformLoginWebPolicy.isSuccessPage(kugou, "https://login-user.kugou.com/login/"))
    }

    /** 适配与主题脚本限定在实测的官方首页，视口仍按桌面 UA 区分 */
    @Test
    fun onlyMeasuredDesktopHomesUsePopupAdaptation() {
        val netease = PlatformLoginConfig.get("netease")!!
        val qq = PlatformLoginConfig.get("qqmusic")!!
        val kugou = PlatformLoginConfig.get("kugou")!!
        val migu = PlatformLoginConfig.get("migu")!!
        assertFalse(netease.desktopUserAgent)
        assertTrue(qq.desktopUserAgent)
        assertTrue(kugou.desktopUserAgent)
        assertFalse(migu.desktopUserAgent)
        assertFalse(PlatformLoginWebPolicy.usesDesktopPhoneLayout(netease, netease.loginUrl))
        assertFalse(PlatformLoginWebPolicy.usesDesktopPhoneLayout(migu, migu.loginUrl))
        assertTrue(PlatformLoginWebPolicy.shouldAdaptPopup(qq, "https://y.qq.com/"))
        assertFalse(PlatformLoginWebPolicy.shouldAdaptPopup(qq, "https://graph.qq.com/oauth/show"))
        assertFalse(PlatformLoginWebPolicy.shouldAdaptPopup(qq, "https://open.weixin.qq.com/connect/qrconnect"))
        assertTrue(PlatformLoginWebPolicy.usesDesktopPhoneLayout(qq, "https://open.weixin.qq.com/connect/qrconnect"))
        assertTrue(PlatformLoginWebPolicy.shouldAdaptPopup(kugou, "https://www.kugou.com/"))
        assertFalse(PlatformLoginWebPolicy.shouldAdaptPopup(kugou, "https://m.kugou.com/"))
        assertFalse(PlatformLoginWebPolicy.shouldAdaptPopup(kugou, "https://login-user.kugou.com/login/"))
        assertTrue(PlatformLoginWebPolicy.usesDesktopPhoneLayout(kugou, "https://login-user.kugou.com/login/"))
        assertTrue(PlatformLoginWebPolicy.shouldAdaptPopup(migu, "https://music.migu.cn/v5/"))
        assertFalse(PlatformLoginWebPolicy.shouldAdaptPopup(migu, "https://passport.migu.cn/login"))
        assertFalse(PlatformLoginWebPolicy.shouldAdaptPopup(migu, "https://login.migu.cn/"))
        val neteaseScript = PlatformLoginScripts.forPlatform("netease")
        assertTrue(neteaseScript.contains("手机号登录"))
        assertTrue(neteaseScript.contains("同意并继续"))
        assertFalse(neteaseScript.contains("consent.click()"))
        assertTrue(PlatformLoginScripts.forPlatform("qqmusic").contains(".yqq-dialog-root"))
        assertTrue(PlatformLoginScripts.forPlatform("kugou").contains("#KgPopupLoginBox"))
        assertTrue(PlatformLoginScripts.forPlatform("migu").contains(".migu-auth-dialog"))
        assertEquals("", PlatformLoginScripts.forPlatform("unknown"))
        assertEquals(setOf("https://y.music.163.com"), PlatformLoginScripts.documentStartOrigins("netease"))
        assertEquals(
            setOf("https://y.qq.com", "https://graph.qq.com"),
            PlatformLoginScripts.documentStartOrigins("qqmusic"),
        )
        assertEquals(
            setOf("https://www.kugou.com", "https://m.kugou.com", "https://login-user.kugou.com"),
            PlatformLoginScripts.documentStartOrigins("kugou"),
        )
        assertEquals(
            setOf("https://music.migu.cn", "https://passport.migu.cn"),
            PlatformLoginScripts.documentStartOrigins("migu"),
        )
        assertTrue(PlatformLoginScripts.documentStartOrigins("kuwo").isEmpty())
    }

    /** 统一主题的平台用不透明首帧遮罩等待顶层脚本就绪，网易云和酷我保持原流程 */
    @Test
    fun onlyUnifiedThemePlatformsRequireCoverAndTopLevelDocumentStart() {
        listOf("netease", "kuwo").forEach { id ->
            val spec = PlatformLoginConfig.get(id)!!
            assertFalse(id, PlatformLoginWebPolicy.requiresThemeCover(spec))
        }
        listOf("qqmusic", "kugou", "migu").forEach { id ->
            val spec = PlatformLoginConfig.get(id)!!
            assertTrue(id, PlatformLoginWebPolicy.requiresThemeCover(spec))
            val script = PlatformLoginScripts.documentStartScript(id)
            assertTrue("$id cover ready", script.contains("window.__splayerOfficialLoginReady = \"$id\""))
            assertTrue("$id viewport lock", script.contains("width:100vw!important"))
            assertTrue("$id overscroll lock", script.contains("overscroll-behavior:none!important"))
            assertTrue("$id font lock", script.contains("text-size-adjust:100%!important"))
            assertTrue("$id top guard", script.contains("window.top !== window"))
            assertTrue("$id frame guard", script.contains("if (window.top === window) return;"))
        }
        assertFalse(PlatformLoginScripts.documentStartScript("netease").contains("__splayerOfficialLoginReady"))
        assertTrue(PlatformLoginScripts.documentStartScript("kuwo").isEmpty())
    }

    /** QQ 统一主题只调整布局与外观，不隐藏官方验证节点或强制切换登录模式 */
    @Test
    fun qqThemeKeepsOfficialVerificationAndModeChoice() {
        val script = PlatformLoginScripts.documentStartScript("qqmusic")
        assertFalse(script.contains(".login-card__verify"))
        assertFalse(script.contains(".scan-login-panel"))
        assertFalse(script.contains(".login-mode-switcher"))
        assertFalse(script.contains("chooseAccount"))
        assertFalse(script.contains("账密登录"))
        assertFalse(script.contains("display:block!important;position:static"))
    }

    /** 酷狗成功回调只认登录 iframe 的官方 regok 页面，普通登录页不能提前触发回传 */
    @Test
    fun kugouReturnRecognizesOnlyOfficialIframeCallback() {
        val kugou = PlatformLoginConfig.get("kugou")!!
        assertTrue(
            PlatformLoginWebPolicy.isKugouLoginReturn(
                kugou,
                "https://staticssl.kugou.com/common/html/login/regok.html?callback=UsLoginCallback",
            ),
        )
        assertTrue(
            PlatformLoginWebPolicy.isKugouLoginReturn(
                kugou,
                "https://STATICSSL.KUGOU.COM:443/common/html/login/regok.html",
            ),
        )
        assertFalse(
            PlatformLoginWebPolicy.isKugouLoginReturn(
                kugou,
                "https://login-user.kugou.com/login/?redirect_uri=https://staticssl.kugou.com/common/html/login/regok.html",
            ),
        )
        assertFalse(
            PlatformLoginWebPolicy.isKugouLoginReturn(
                kugou,
                "https://staticssl.kugou.com.evil.example/common/html/login/regok.html",
            ),
        )
        assertFalse(
            PlatformLoginWebPolicy.isKugouLoginReturn(
                PlatformLoginConfig.get("qqmusic")!!,
                "https://staticssl.kugou.com/common/html/login/regok.html",
            ),
        )
    }
}
