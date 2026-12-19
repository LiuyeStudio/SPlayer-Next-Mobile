package com.splayer.next

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * 官方登录白名单、成功域和桌面手机视口的纯逻辑单测
 */
class PlatformLoginWebPolicyTest {
    private val platforms = listOf("netease", "qqmusic", "kugou", "kuwo", "migu")
    private val nonce = "0123456789abcdef0123456789abcdef"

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

    /** 酷狗登录风控的腾讯验证码是显式允许的第三方子帧，其他第三方仍拒绝 */
    @Test
    fun kugouAllowsOnlyMeasuredRiskControlFrames() {
        val kugou = PlatformLoginConfig.get("kugou")!!
        val captcha = "https://turing.captcha.gtimg.com/1/template/drag_ele.html"
        assertTrue(PlatformLoginWebPolicy.isAllowedEmbeddedUrl(kugou, captcha))
        assertTrue(PlatformLoginWebPolicy.isAllowedEmbeddedUrl(kugou, "https://turing.captcha.qcloud.com/TCaptcha.js"))
        assertTrue(
            PlatformLoginWebPolicy.isAllowedEmbeddedUrl(
                kugou,
                "https://turing.captcha.gtimg.com/1/template/drag_ele.html",
            ),
        )
        assertFalse(PlatformLoginWebPolicy.isAllowedUrl(kugou, captcha))
        assertTrue(PlatformLoginWebPolicy.isBlockingMainNavigation(kugou, captcha, true))
        assertFalse(PlatformLoginWebPolicy.isBlockingMainNavigation(kugou, captcha, false))
        assertFalse(PlatformLoginWebPolicy.isAllowedEmbeddedUrl(kugou, "https://captcha.example/"))
        assertFalse(PlatformLoginWebPolicy.isAllowedEmbeddedUrl(kugou, "https://evil.turing.captcha.gtimg.com/"))
        assertFalse(PlatformLoginWebPolicy.isAllowedEmbeddedUrl(kugou, "https://turing.captcha.gtimg.com.evil.example/"))
        assertFalse(PlatformLoginWebPolicy.isAllowedEmbeddedUrl(kugou, "http://turing.captcha.qcloud.com/"))
        assertFalse(PlatformLoginWebPolicy.isSuccessPage(kugou, "https://turing.captcha.gtimg.com/"))
        assertFalse(
            PlatformLoginWebPolicy.isAllowedEmbeddedUrl(
                PlatformLoginConfig.get("kuwo")!!,
                "https://turing.captcha.qcloud.com/",
            ),
        )
        assertTrue(PlatformLoginWebPolicy.isBlockingMainNavigation(kugou, "https://captcha.example/", true))
        assertFalse(PlatformLoginWebPolicy.isBlockingMainNavigation(kugou, "https://captcha.example/", false))
        assertFalse(PlatformLoginWebPolicy.isBlockingMainNavigation(kugou, "https://www.kugou.com/", true))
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
        assertEquals("", PlatformLoginScripts.forPlatform("netease", nonce))
        assertEquals("", PlatformLoginScripts.documentStartScript("netease", nonce))
        assertEquals(emptySet<String>(), PlatformLoginScripts.documentStartOrigins("netease"))
        assertTrue(PlatformLoginScripts.forPlatform("qqmusic", nonce).contains(".yqq-dialog-root"))
        assertTrue(PlatformLoginScripts.forPlatform("kugou", nonce).contains("#KgPopupLoginBox"))
        assertTrue(PlatformLoginScripts.forPlatform("migu", nonce).contains(".migu-auth-dialog"))
        assertEquals("", PlatformLoginScripts.forPlatform("unknown", nonce))
        assertEquals(
            setOf("https://y.qq.com", "https://graph.qq.com"),
            PlatformLoginScripts.documentStartOrigins("qqmusic"),
        )
        assertEquals(
            setOf(
                "https://www.kugou.com",
                "https://m.kugou.com",
                "https://login-user.kugou.com",
                "https://staticssl.kugou.com",
            ),
            PlatformLoginScripts.documentStartOrigins("kugou"),
        )
        assertEquals(
            setOf("https://music.migu.cn", "https://passport.migu.cn"),
            PlatformLoginScripts.documentStartOrigins("migu"),
        )
        assertEquals(
            setOf(
                "https://www.kuwo.cn",
                "https://m.kuwo.cn",
                "https://passport.kuwo.cn",
                "https://login.kuwo.cn",
            ),
            PlatformLoginScripts.documentStartOrigins("kuwo"),
        )
    }

    /** 统一主题的平台用不透明首帧遮罩等待顶层脚本就绪，网易云保持原流程 */
    @Test
    fun onlyUnifiedThemePlatformsRequireCoverAndTopLevelDocumentStart() {
        listOf("netease").forEach { id ->
            val spec = PlatformLoginConfig.get(id)!!
            assertFalse(id, PlatformLoginWebPolicy.requiresThemeCover(spec))
        }
        listOf("qqmusic", "kugou", "migu").forEach { id ->
            val spec = PlatformLoginConfig.get(id)!!
            assertTrue(id, PlatformLoginWebPolicy.requiresThemeCover(spec))
            val script = PlatformLoginScripts.documentStartScript(id, nonce)
            assertTrue("$id cover ready", script.contains("window.__splayerOfficialLoginReady = \"$id\""))
            assertTrue("$id viewport lock", script.contains("width:100vw!important"))
            assertTrue("$id overscroll lock", script.contains("overscroll-behavior:none!important"))
            assertTrue("$id font lock", script.contains("text-size-adjust:100%!important"))
            assertTrue("$id top guard", script.contains("window.top !== window"))
            assertTrue("$id frame guard", script.contains("if (window.top === window) return;"))
        }
        val kuwoSpec = PlatformLoginConfig.get("kuwo")!!
        assertFalse(PlatformLoginWebPolicy.requiresThemeCover(kuwoSpec))
        val kuwo = PlatformLoginScripts.documentStartScript("kuwo", nonce)
        assertTrue(kuwo.contains("window.__splayerOfficialLoginReady = \"kuwo\""))
        assertTrue(kuwo.contains("width:var(--splayer-kuwo-viewport-w,100vw)!important"))
        assertTrue(kuwo.contains("height:var(--splayer-kuwo-viewport-h,100vh)!important"))
        assertTrue(kuwo.contains("left:calc(var(--splayer-kuwo-viewport-w,100vw) - 108px)!important"))
        assertTrue(kuwo.contains("overscroll-behavior:none!important"))
        assertTrue(kuwo.contains("window.top !== window"))
        assertFalse(PlatformLoginScripts.documentStartScript("netease", nonce).contains("__splayerOfficialLoginReady"))
        assertTrue(PlatformLoginScripts.documentStartScript("netease", nonce).isEmpty())
        assertTrue(PlatformLoginScripts.statusScript("netease", nonce).contains("splayer-platform-login"))
        platforms.filter { it != "netease" }.forEach { id ->
            val script = PlatformLoginScripts.documentStartScript(id, nonce)
            assertTrue("$id document start status", script.contains("splayer-platform-login"))
            assertTrue("$id document start status platform", script.contains("var PLATFORM = \"$id\";"))
            if (id != "kuwo") {
                assertFalse("$id document start never writes another platform ready marker", script.contains("window.__splayerOfficialLoginReady = \"kuwo\""))
            }
            assertEquals(
                "$id top status script stays single-shot",
                1,
                script.split("window.__splayerPlatformLoginWatching = true").size - 1,
            )
        }
        assertTrue(kuwo.contains(PlatformLoginScripts.statusScript("kuwo", nonce)))
        assertTrue(kuwo.contains(PlatformLoginScripts.forPlatform("kuwo", nonce)))
    }

    /** 页面状态桥只上报固定阶段和原因码，经原生桥发送字符串 JSON，不读写或打印任何凭证值 */
    @Test
    fun statusBridgeReportsOnlyFixedPhasesAndReasons() {
        platforms.forEach { id ->
            val script = PlatformLoginScripts.statusScript(id, nonce)
            assertTrue(id, script.isNotEmpty())
            assertTrue(id, script.contains("var TYPE = \"splayer-platform-login\";"))
            assertTrue(id, script.contains("window.top !== window"))
            assertTrue(id, script.contains("sendNative(stringify(message));"))
            assertTrue(id, script.contains("sendNative = bridge.postMessage.bind(bridge);"))
            assertTrue(id, script.contains("var stringify = JSON.stringify;"))
            assertTrue(id, script.contains("message.nonce = NONCE;"))
            assertFalse(id, script.contains("window.postMessage(message"))
            assertTrue(id, script.contains("notify(\"ready\")"))
            assertTrue(id, script.contains("notify(\"returning\", \"completed\")"))
            assertTrue("$id bytecode size guard", script.length < 12000)
            assertEquals(
                "$id status never listens to forged window messages",
                0,
                script.split("window.addEventListener(\"message\"").size - 1,
            )
            assertFalse("$id never logs credentials", script.contains("console."))
            assertFalse("$id never embeds cookie values", script.contains("document.cookie ="))
            assertFalse("$id never posts raw cookie", script.contains("postMessage(document.cookie"))
        }
        assertEquals("", PlatformLoginScripts.statusScript("unknown", nonce))
        listOf("qqmusic", "kugou", "kuwo", "migu").forEach { id ->
            val status = PlatformLoginScripts.statusScript(id, nonce)
            assertTrue("$id status defers ready to theme", status.contains("var autoReady = PLATFORM === \"netease\";"))
            assertFalse("$id status never marks ready at document start", status.contains("notify(\"ready\");\n          if (window.__splayerPlatformLoginWatching)"))
        }
        val kuwo = PlatformLoginScripts.forPlatform("kuwo", nonce)
        assertTrue(kuwo.contains(PlatformLoginScripts.statusScript("kuwo", nonce)))
        assertTrue(kuwo.contains("window.__splayerOfficialLoginReady = \"kuwo\""))
        val qq = PlatformLoginScripts.forPlatform("qqmusic", nonce)
        assertTrue(qq.contains("window.__splayerOfficialLoginReady = \"qqmusic\";\n    notifyStatus(\"ready\");"))
        assertTrue(qq.contains("notifyStatus(\"blocked\", \"user-canceled\")"))
        val kugou = PlatformLoginScripts.forPlatform("kugou", nonce)
        assertTrue(kugou.contains("window.__splayerOfficialLoginReady = \"kugou\";\n    notifyStatus(\"ready\");"))
        assertTrue(kugou.contains("reportNavigationBlocked"))
        assertTrue(PlatformLoginScripts.forPlatform("migu", nonce).contains("notifyStatus(\"ready\")"))
        assertTrue(PlatformLoginScripts.documentStartScript("kugou", nonce).contains("/common/html/login/regok.html"))
        assertTrue(PlatformLoginScripts.documentStartScript("kugou", nonce).contains("phase: \"returning\", reason: \"completed\""))
        assertEquals(
            "migu ready calls stay guarded by autoReady",
            2,
            PlatformLoginScripts.statusScript("migu", nonce).split("if (autoReady) notify(\"ready\")").size - 1,
        )
    }

    /** 页面会话随机数必须由原生传入合法十六进制串，缺失或夹带脚本内容均在生成前拒绝 */
    @Test
    fun pageScriptsRejectMissingOrMalformedNonce() {
        val invalid =
            listOf(
                "",
                "0123456789abcdef0123456789abcde",
                "0123456789abcdef0123456789abcdef0",
                "0123456789ABCDEF0123456789ABCDEF",
                "0123456789abcdef0123456789abcdeg",
                "0123456789abcdef 123456789abcde",
                "0123456789abcdef0123456789abcde\";",
                "__SPLAYER_PAGE_NONCE__",
            )
        invalid.forEach { value ->
            assertThrows(IllegalArgumentException::class.java) {
                PlatformLoginScripts.statusScript("kugou", value)
            }
            platforms.forEach { id ->
                assertThrows(IllegalArgumentException::class.java) {
                    PlatformLoginScripts.forPlatform(id, value)
                }
                assertThrows(IllegalArgumentException::class.java) {
                    PlatformLoginScripts.documentStartScript(id, value)
                }
            }
        }
    }

    /** 会话随机数只进入各自脚本闭包，普通页面脚本无法调用带权通知器或从窗口事件读取 */
    @Test
    fun pageScriptsKeepNonceInsidePrivateSenders() {
        val expectedDocumentSenders = mapOf("netease" to 0, "qqmusic" to 2, "kugou" to 3, "kuwo" to 2, "migu" to 2)
        platforms.forEach { id ->
            val status = PlatformLoginScripts.statusScript(id, nonce)
            val documentStart = PlatformLoginScripts.documentStartScript(id, nonce)
            assertEquals("$id status single closure nonce", 1, status.split("var NONCE = \"$nonce\";").size - 1)
            assertEquals("$id document sender count", expectedDocumentSenders.getValue(id), documentStart.split("var NONCE = \"$nonce\";").size - 1)
            listOf(status, documentStart, PlatformLoginScripts.forPlatform(id, nonce)).forEach { script ->
                assertFalse("$id placeholder resolved", script.contains("__SPLAYER_PAGE_NONCE__"))
                assertFalse("$id no callable notifier", script.contains("__splayerPlatformLoginNotify"))
                assertFalse("$id no public boundary", Regex("""window\.__splayerPlatformLogin\s*=""").containsMatchIn(script))
                assertFalse("$id no window broadcast", script.contains("window.postMessage(") || script.contains("window.top.postMessage("))
                assertFalse("$id no overridable stringify at send", script.contains("JSON.stringify(message)"))
                assertFalse(
                    "$id nonce never on window or storage",
                    Regex("""(window|localStorage|sessionStorage)\.(NONCE|nonce)|(localStorage|sessionStorage)\.setItem""").containsMatchIn(script),
                )
            }
        }
        val statusSenders = mapOf("netease" to 1, "qqmusic" to 1, "kugou" to 1, "kuwo" to 1, "migu" to 1)
        platforms.forEach { id ->
            val script = PlatformLoginScripts.statusScript(id, nonce)
            assertEquals("$id status stamps nonce", statusSenders.getValue(id), script.split("message.nonce = NONCE;").size - 1)
            assertTrue("$id status captures stringify", script.contains("var stringify = JSON.stringify;"))
            assertTrue("$id status captures bridge", script.contains("sendNative = bridge.postMessage.bind(bridge);"))
            assertTrue("$id status uses captured sender", script.contains("sendNative(stringify(message));"))
        }
        listOf("qqmusic", "kugou", "kuwo", "migu").forEach { id ->
            val script = PlatformLoginScripts.forPlatform(id, nonce)
            val assignments = script.split("message.nonce = NONCE;").size - 1
            val literals = script.split("nonce: NONCE }").size - 1
            assertEquals("$id status and theme stamp nonce", 2, assignments + literals)
            assertTrue("$id theme captures stringify", script.contains("var stringify = JSON.stringify;"))
            assertTrue("$id theme captures bridge", script.contains("sendNative = bridge.postMessage.bind(bridge);"))
            assertTrue("$id theme uses captured sender", script.contains("sendNative(stringify(message));"))
        }
        assertEquals(
            "migu theme stamps nonce in its literal",
            1,
            PlatformLoginScripts.forPlatform("migu", nonce).split("nonce: NONCE }").size - 1,
        )
        val kugou = PlatformLoginScripts.documentStartScript("kugou", nonce)
        assertTrue("kugou return stamps nonce", kugou.contains("var message = { type: \"splayer-platform-login\", phase: \"returning\", reason: \"completed\", nonce: NONCE };"))
        assertTrue("kugou return captures stringify", kugou.contains("var stringify = JSON.stringify;"))
        assertTrue("kugou return uses captured bridge", kugou.contains("bridge.postMessage.bind(bridge)(stringify(message));"))
    }

    /** 消息桥只在脚本首次求值时捕获，通知阶段不回读页面可替换的全局对象 */
    @Test
    fun pageScriptsCaptureBridgeOnlyDuringEvaluation() {
        platforms.forEach { id ->
            listOf(
                PlatformLoginScripts.statusScript(id, nonce),
                PlatformLoginScripts.forPlatform(id, nonce),
                PlatformLoginScripts.documentStartScript(id, nonce),
            ).forEach { script ->
                assertFalse("$id never retries bridge capture while notifying", script.contains("if (!sendNative) connectNative();"))
            }
        }
    }

    /** QQ 与酷狗不再隐藏官方关闭入口，弹窗被关闭或未出现时显式上报且不强制重开 */
    @Test
    fun officialDialogsKeepCloseEntryAndReportBlockedState() {
        val qq = PlatformLoginScripts.forPlatform("qqmusic", nonce)
        assertFalse(qq.contains(".yqq-dialog-close"))
        assertTrue(qq.contains("if (state.closedReported || state.blockedReported) return;"))
        assertTrue(qq.contains("notifyStatus(\"blocked\", \"navigation-blocked\")"))
        assertTrue(qq.contains("if (Date.now() - state.missingSince < 1500) return;"))
        val kugou = PlatformLoginScripts.forPlatform("kugou", nonce)
        assertTrue(kugou.contains("if (state.dialog || state.closedReported || state.blockedReported) return;"))
        assertTrue(kugou.contains("notifyStatus(\"blocked\", \"user-canceled\")"))
        assertTrue(kugou.contains("if (Date.now() - state.missingSince < 1500) return;"))
        assertFalse(kugou.contains(".yqq-dialog-close"))
    }

    /** 酷我成功页只认业务主域，登录子域与第三方域不能触发凭证回传 */
    @Test
    fun kuwoSuccessHostsStayOnBusinessHosts() {
        val kuwo = PlatformLoginConfig.get("kuwo")!!
        assertTrue(PlatformLoginWebPolicy.isAllowedUrl(kuwo, kuwo.loginUrl))
        assertEquals(listOf("*.kuwo.cn"), kuwo.allowedHosts)
        assertEquals(listOf("www.kuwo.cn", "m.kuwo.cn"), kuwo.successHosts)
        assertEquals(
            listOf("www.kuwo.cn", "m.kuwo.cn", "passport.kuwo.cn", "login.kuwo.cn"),
            kuwo.cookieUrls.map { java.net.URI(it).host }.distinct(),
        )
        assertTrue(PlatformLoginWebPolicy.isSuccessPage(kuwo, "https://www.kuwo.cn/"))
        assertTrue(PlatformLoginWebPolicy.isSuccessPage(kuwo, "https://m.kuwo.cn/newh5app/play_detail/1"))
        assertFalse(PlatformLoginWebPolicy.isSuccessPage(kuwo, "https://passport.kuwo.cn/"))
        assertFalse(PlatformLoginWebPolicy.isSuccessPage(kuwo, "https://login.kuwo.cn/"))
        assertFalse(PlatformLoginWebPolicy.isSuccessPage(kuwo, "https://www.kuwo.cn.evil.example/"))
        assertTrue(kuwo.desktopUserAgent)
        assertTrue(PlatformLoginWebPolicy.shouldAdaptPopup(kuwo, "https://www.kuwo.cn/"))
        assertFalse(PlatformLoginWebPolicy.shouldAdaptPopup(kuwo, "https://m.kuwo.cn/"))
        assertTrue(PlatformLoginWebPolicy.usesDesktopPhoneLayout(kuwo, kuwo.loginUrl))
        assertFalse(PlatformLoginWebPolicy.requiresThemeCover(kuwo))
    }

    /** 三个统一主题必须等子框架完成样式和布局后才亮屏，顶层脚本不能提前撤下遮罩 */
    @Test
    fun unifiedThemeRevealWaitsForStyledFrame() {
        val expectations =
            mapOf(
                "qqmusic" to
                    "if (!state.frameReady || !state.dialog || !ensureStyle()) return;",
                "kugou" to "if (!state.frameReady || !state.dialog || !ensureStyle()) return;",
                "migu" to "if (!frameReady || !isVisible(frame)) return;",
            )
        expectations.forEach { (id, revealGuard) ->
            val script = PlatformLoginScripts.documentStartScript(id, nonce)
            val marker = "window.__splayerOfficialLoginReady = \"$id\""
            assertTrue("$id waits for child frame", script.contains(revealGuard))
            assertEquals("$id single top-level reveal", 1, script.split(marker).size - 1)
            assertTrue(
                "$id child reports readiness",
                script.contains(
                    "window.parent.postMessage({ source: \"splayer-login-theme\", platform: \"$id\" }, \"*\")",
                ),
            )
            assertTrue("$id observes early style root", script.contains("watchStyleRoot"))
            assertTrue("$id frame ready coefficient", script.contains("frameReady = true"))
            assertTrue("$id waits for document load", script.contains("document.readyState"))
        }
        val qq = PlatformLoginScripts.documentStartScript("qqmusic", nonce)
        assertTrue(qq.contains("function hasReadyLoginView()"))
        assertTrue(qq.contains(".scan-login-panel,.password-login-panel"))
        assertTrue(qq.contains("if (document.readyState !== \"complete\" || !hasReadyLoginView()) return;"))
        assertTrue("qq stays styled after chrome is appended", qq.contains("if (added) return true;"))
    }

    /** 页面和 iframe 同时锁定横纵轴、回弹与滚动链，字体设置和输入控件行高保持确定 */
    @Test
    fun unifiedThemeLocksBothAxesAndDeterministicTypography() {
        listOf("qqmusic", "kugou", "migu").forEach { id ->
            val script = PlatformLoginScripts.documentStartScript(id, nonce)
            assertTrue("$id horizontal overscroll", script.contains("overscroll-behavior-x:none!important"))
            assertTrue("$id vertical overscroll", script.contains("overscroll-behavior-y:none!important"))
            assertTrue("$id clipped overflow", script.contains("overflow:clip!important"))
            assertTrue("$id no touch panning", script.contains("touch-action:none!important"))
            assertTrue("$id locked text size", script.contains("text-size-adjust:100%!important"))
        }
        val qq = PlatformLoginScripts.documentStartScript("qqmusic", nonce)
        assertTrue(qq.contains(".login-input{box-sizing:border-box!important"))
        assertTrue(qq.contains("height:49px!important;line-height:normal!important"))
        val kugou = PlatformLoginScripts.documentStartScript("kugou", nonce)
        assertTrue(kugou.contains("height:60px!important;line-height:normal!important"))
        val migu = PlatformLoginScripts.documentStartScript("migu", nonce)
        assertTrue(migu.contains("height:60px!important;line-height:normal!important"))
        assertTrue(migu.contains("box-sizing:border-box!important"))
    }

    /** QQ 统一主题只调整布局与外观，不隐藏官方验证节点或强制切换登录模式 */
    @Test
    fun qqThemeKeepsOfficialVerificationAndModeChoice() {
        val script = PlatformLoginScripts.documentStartScript("qqmusic", nonce)
        assertFalse(script.contains(".login-card__verify{"))
        assertFalse(script.contains(".scan-login-panel{"))
        assertFalse(script.contains(".login-mode-switcher{"))
        assertFalse(script.contains("chooseAccount"))
        assertFalse(script.contains("账密登录"))
        assertFalse(script.contains("display:block!important;position:static"))
        assertTrue(script.contains(".scan-login-panel,.password-login-panel"))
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
