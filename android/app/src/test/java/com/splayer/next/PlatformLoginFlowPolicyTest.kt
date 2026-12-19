package com.splayer.next

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 网页登录来源、页面阶段消息、终态文案与超时策略的 JVM 纯逻辑单测 */
class PlatformLoginFlowPolicyTest {
    private val kuwo = requireNotNull(PlatformLoginConfig.get("kuwo"))

    /**
     * 构造官方来源的页面消息
     * @param phase - 页面阶段
     * @param reason - 可选的共享原因码
     * @param origin - WebView 报告来源
     * @returns 解析后的页面事件或 null
     */
    private fun event(
        phase: String?,
        reason: String? = null,
        origin: String = "https://www.kuwo.cn",
    ): PlatformLoginPageEvent? =
        PlatformLoginFlowPolicy.parsePageEvent(
            PlatformLoginFlowPolicy.PAGE_MESSAGE_TYPE,
            phase,
            reason,
            origin,
            kuwo,
        )

    /** 官方根域及登录子域可以上报，相似后缀、降级协议和夹带路径的来源都必须拒绝 */
    @Test
    fun officialOriginsAcceptConfiguredSubdomainsAndRejectLookalikes() {
        val allowed = listOf(
            "https://www.kuwo.cn",
            "https://m.kuwo.cn",
            "https://passport.kuwo.cn",
            "https://login.kuwo.cn",
            "https://WWW.KUWO.CN:443",
            "https://www.kuwo.cn/",
        )
        allowed.forEach { origin ->
            assertTrue(origin, PlatformLoginWebPolicy.isAllowedOrigin(kuwo, origin))
            assertNotNull(origin, event("ready", origin = origin))
        }
        val rejected = listOf(
            "",
            " ",
            "http://www.kuwo.cn",
            "https://kuwo.cn.evil.example",
            "https://evilkuwo.cn",
            "https://www.kuwo.cn.evil.example",
            "https://www.kuwo.cn@evil.example",
            "https://user@www.kuwo.cn",
            "https://www.kuwo.cn:8443",
            "https://www.kuwo.cn/login",
            "https://www.kuwo.cn/?from=login",
            "https://www.kuwo.cn/#login",
            "https://www.kuwo.cn./",
            "https://www.kuwo.cn\\@evil.example",
            "mqqapi://login",
            "javascript:alert(1)",
        )
        rejected.forEach { origin ->
            assertFalse(origin, PlatformLoginWebPolicy.isAllowedOrigin(kuwo, origin))
            assertNull(origin, event("ready", origin = origin))
        }
    }

    /** WebView 来源规则同时包含根域与通配域，且不把通配符直接交给 AndroidX */
    @Test
    fun originRulesCoverApexAndSubdomainsForEveryPlatform() {
        val ids = listOf("netease", "qqmusic", "kugou", "kuwo", "migu")
        ids.forEach { id ->
            val spec = requireNotNull(PlatformLoginConfig.get(id))
            val rules = PlatformLoginWebPolicy.allowedOriginRules(spec)
            assertTrue(id, rules.isNotEmpty())
            assertTrue(id, rules.all { it.startsWith("https://") })
            assertTrue(id, rules.none { it.contains("://*") && !it.startsWith("https://*.") })
            spec.allowedHosts.filter { it.startsWith("*.") }.forEach { rule ->
                val root = rule.removePrefix("*.")
                assertTrue("$id $root", rules.contains("https://$root"))
                assertTrue("$id $rule", rules.contains("https://$rule"))
            }
        }
        val kuwoRules = PlatformLoginWebPolicy.allowedOriginRules(kuwo)
        assertEquals(setOf("https://kuwo.cn", "https://*.kuwo.cn"), kuwoRules)
        assertFalse(kuwoRules.contains("https://*"))
    }

    /** 类型、阶段必须严格匹配，URL 路径或页面自行新增的 reason 不会进入原生状态机 */
    @Test
    fun pageMessagesRequireKnownTypePhaseAndReason() {
        val type = PlatformLoginFlowPolicy.PAGE_MESSAGE_TYPE
        assertNotNull(event("ready"))
        assertNotNull(event("returning", "completed"))
        assertNotNull(event("blocked", "user-canceled"))
        assertNotNull(event("blocked", "navigation-blocked"))
        assertNotNull(event("error", "bridge-error"))
        assertNull(PlatformLoginFlowPolicy.parsePageEvent("splayer-platform-login-ack", "ready", null, "https://www.kuwo.cn", kuwo))
        assertNull(PlatformLoginFlowPolicy.parsePageEvent(type.uppercase(), "ready", null, "https://www.kuwo.cn", kuwo))
        assertNull(event(null))
        assertNull(event("READY"))
        assertNull(event("success"))
        assertNull(event("ready", "completed")?.reason)
        assertNull(event("returning", "user-canceled")?.reason)
        assertNull(event("returning", "login-timeout")?.reason)
        assertNull(event("blocked", "completed")?.reason)
        assertNull(event("blocked", "bridge-error")?.reason)
        assertNull(event("error", "completed")?.reason)
        assertNull(event("error", "token=secret")?.reason)
    }

    /** returning 的宽限不能由页面改为取消或超时，blocked 的关闭提示不能冒充终态原因 */
    @Test
    fun reasonNormalizationKeepsNativeTerminalOwnership() {
        assertEquals("completed", event("returning", "completed")?.reason)
        assertEquals("user-canceled", event("blocked", "user-canceled")?.reason)
        assertEquals("navigation-blocked", event("blocked", "navigation-blocked")?.reason)
        assertEquals("bridge-error", event("error", "bridge-error")?.reason)
        assertEquals(
            "navigation-blocked",
            event("error", "navigation-blocked")?.let(PlatformLoginFlowPolicy::pageErrorReason),
        )
        assertEquals(
            "credential-missing",
            event("error", "credential-missing")?.let(PlatformLoginFlowPolicy::pageErrorReason),
        )
        assertEquals(
            "webview-unavailable",
            event("error", "webview-unavailable")?.let(PlatformLoginFlowPolicy::pageErrorReason),
        )
        event("error", "completed")?.let {
            assertEquals("bridge-error", PlatformLoginFlowPolicy.pageErrorReason(it))
        }
        event("blocked", "completed")?.let {
            assertEquals("bridge-error", PlatformLoginFlowPolicy.pageBlockedReason(it))
        }
        assertEquals(
            "user-canceled",
            event("blocked", "user-canceled")?.let(PlatformLoginFlowPolicy::pageBlockedReason),
        )
        assertEquals(
            "navigation-blocked",
            event("blocked", "navigation-blocked")?.let(PlatformLoginFlowPolicy::pageBlockedReason),
        )
    }

    /** 超时、提取宽限和页面阻塞都使用固定常量，且页面提示不会延长原生总时限 */
    @Test
    fun timeoutAndCredentialGraceStayIndependentOfPageMessages() {
        assertEquals(90_000L, PlatformLoginFlowPolicy.LOGIN_TIMEOUT_MS)
        assertEquals(12_000L, PlatformLoginFlowPolicy.CREDENTIAL_GRACE_MS)
        assertTrue(PlatformLoginFlowPolicy.CREDENTIAL_GRACE_MS in 1 until PlatformLoginFlowPolicy.LOGIN_TIMEOUT_MS)
        assertEquals("登录超时，请重新打开登录页后重试", PlatformLoginFlowPolicy.terminalMessage("timeout", "login-timeout"))
        assertEquals("未获取到有效的登录凭证，请重新登录", PlatformLoginFlowPolicy.terminalMessage("error", "credential-missing"))
        assertEquals("已取消登录", PlatformLoginFlowPolicy.terminalMessage("canceled", "user-canceled"))
    }

    /** 弹窗被关闭只是可重试提示，返回文案保留剩余倒计时并引导用户手动重新点击 */
    @Test
    fun popupClosedAndBlockedMessagesAreActionableWithoutBeingTerminal() {
        val popup = PlatformLoginFlowPolicy.popupClosedMessage(37)
        assertTrue(popup.contains("登录弹窗已关闭"))
        assertTrue(popup.contains("重新点击登录"))
        assertTrue(popup.contains("37"))
        val blocked = PlatformLoginFlowPolicy.blockedMessage(36)
        assertTrue(blocked.contains("已拦截非官方地址"))
        assertTrue(blocked.contains("36"))
        val returning = PlatformLoginFlowPolicy.returningMessage()
        assertTrue(returning.contains("正在获取登录凭证"))
        assertFalse(returning.contains("成功"))
    }

    /** 所有终态组合都有稳定说明，且说明不泄露 cookie 或 token 字段与值 */
    @Test
    fun terminalMessagesDescribeEveryOutcomeWithoutCredentialData() {
        val statuses = listOf("success", "canceled", "timeout", "error", "unsupported")
        val reasons = listOf(
            "completed",
            "user-canceled",
            "login-timeout",
            "webview-unavailable",
            "navigation-blocked",
            "credential-missing",
            "bridge-error",
            "unsupported-platform",
        )
        statuses.forEach { status ->
            reasons.forEach { reason ->
                val message = PlatformLoginFlowPolicy.terminalMessage(status, reason)
                assertTrue("$status/$reason", message.isNotBlank())
                assertFalse(message, message.contains("cookie", ignoreCase = true))
                assertFalse(message, message.contains("token", ignoreCase = true))
                assertFalse(message, message.contains("="))
            }
        }
        val cases = mapOf(
            ("success" to "completed") to "登录成功，正在返回应用",
            ("canceled" to "user-canceled") to "已取消登录",
            ("timeout" to "login-timeout") to "登录超时，请重新打开登录页后重试",
            ("unsupported" to "unsupported-platform") to "暂不支持该平台的网页登录",
            ("error" to "webview-unavailable") to "登录页加载失败，请检查网络后重试",
            ("error" to "navigation-blocked") to "登录页访问了非官方地址，已拦截，请重新打开登录页",
            ("error" to "credential-missing") to "未获取到有效的登录凭证，请重新登录",
            ("error" to "bridge-error") to "登录页状态同步失败，请重试",
        )
        cases.forEach { (key, expected) ->
            assertEquals(expected, PlatformLoginFlowPolicy.terminalMessage(key.first, key.second))
        }
        assertEquals("登录未能完成，请重试", PlatformLoginFlowPolicy.terminalMessage("error", "completed"))
    }

    /** 进度、等待与开始文案对进度的边界值钳制，不出现负剩余时间 */
    @Test
    fun progressAndCountdownMessagesClampBoundaryValues() {
        assertEquals("正在加载登录页 0%", PlatformLoginFlowPolicy.loadingMessage(-1))
        assertEquals("正在加载登录页 100%", PlatformLoginFlowPolicy.loadingMessage(101))
        assertTrue(PlatformLoginFlowPolicy.awaitingMessage(-5).endsWith("剩余 0 秒"))
        assertTrue(PlatformLoginFlowPolicy.popupClosedMessage(-5).endsWith("剩余 0 秒"))
        assertTrue(PlatformLoginFlowPolicy.openingMessage("酷我音乐").contains("酷我音乐"))
    }
}
