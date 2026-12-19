package com.splayer.next

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Capacitor 网页登录返回值归一化与凭据隔离的 JVM 纯逻辑单测 */
class PlatformLoginBridgePolicyTest {
    /**
     * 构造原生结果 extras
     * @param status - 共享状态
     * @param reason - 共享原因码
     * @param message - 可选展示文案
     * @param cookie - 可选凭据
     * @returns 结果字段映射
     */
    private fun extras(
        status: String? = null,
        reason: String? = null,
        message: String? = null,
        cookie: String? = null,
    ): Map<String, String?> =
        mapOf(
            PlatformLoginBridgePolicy.EXTRA_STATUS to status,
            PlatformLoginBridgePolicy.EXTRA_REASON to reason,
            PlatformLoginBridgePolicy.EXTRA_MESSAGE to message,
            PlatformLoginBridgePolicy.EXTRA_COOKIE to cookie,
        )

    /** 新版所有非成功终态都保留明确原因，且即使 extras 混入凭据也绝不回传 */
    @Test
    fun newFailureTerminalsNeverExposeCookie() {
        val terminals =
            mapOf(
                "canceled" to "user-canceled",
                "timeout" to "login-timeout",
                "error" to "credential-missing",
                "unsupported" to "unsupported-platform",
            )
        terminals.forEach { (status, reason) ->
            val result =
                PlatformLoginBridgePolicy.resolve(
                    true,
                    extras(status, reason, "可展示的脱敏说明", "MUSIC_U=top-secret"),
                )
            assertEquals(status, result.status)
            assertEquals(reason, result.reason)
            assertEquals("可展示的脱敏说明", result.message)
            assertNull(status, result.cookie)
            assertFalse(result.toString().contains("top-secret"))
            assertFalse(result.toString().contains("MUSIC_U"))
        }
        val withoutReason =
            PlatformLoginBridgePolicy.resolve(
                true,
                extras("timeout", null, null, "MUSIC_U=top-secret"),
            )
        assertEquals("timeout", withoutReason.status)
        assertEquals("login-timeout", withoutReason.reason)
        assertNull(withoutReason.cookie)
    }

    /** 只有 status=success 且带非空 cookie 才回传凭据，缺失或未知状态一律失败关闭 */
    @Test
    fun successRequiresCookieAndUnknownStatusFailsClosed() {
        val success =
            PlatformLoginBridgePolicy.resolve(
                true,
                extras("success", "completed", null, " MUSIC_U=abc; __csrf=xyz "),
            )
        assertEquals("success", success.status)
        assertEquals("completed", success.reason)
        assertEquals("MUSIC_U=abc; __csrf=xyz", success.cookie)
        assertTrue(success.message.isNotBlank())
        assertFalse(success.toString().contains("abc"))
        assertFalse(success.toString().contains("__csrf"))

        val missingCookie =
            PlatformLoginBridgePolicy.resolve(
                true,
                extras("success", "completed", null, "   "),
            )
        assertEquals("error", missingCookie.status)
        assertEquals("credential-missing", missingCookie.reason)
        assertNull(missingCookie.cookie)

        val unknown =
            PlatformLoginBridgePolicy.resolve(
                true,
                extras("successful", "completed", "任意文案", "MUSIC_U=top-secret"),
            )
        assertEquals("error", unknown.status)
        assertEquals("bridge-error", unknown.reason)
        assertNull(unknown.cookie)
        assertFalse(unknown.toString().contains("top-secret"))
    }

    /** 旧版取消与 cookie 结构继续可用，新 extras 不能覆盖旧版取消结果 */
    @Test
    fun legacyCookieAndCanceledResultsRemainCompatible() {
        val legacyCanceled =
            PlatformLoginBridgePolicy.resolve(
                false,
                extras("success", "completed", null, "MUSIC_U=top-secret"),
            )
        assertEquals("canceled", legacyCanceled.status)
        assertEquals("user-canceled", legacyCanceled.reason)
        assertEquals("已取消登录", legacyCanceled.message)
        assertNull(legacyCanceled.cookie)

        val legacySuccess =
            PlatformLoginBridgePolicy.resolve(true, mapOf("cookie" to " MUSIC_U=abc; __csrf=secret "))
        assertEquals("success", legacySuccess.status)
        assertEquals("completed", legacySuccess.reason)
        assertEquals("MUSIC_U=abc; __csrf=secret", legacySuccess.cookie)

        val legacyEmpty = PlatformLoginBridgePolicy.resolve(true, emptyMap())
        assertEquals("error", legacyEmpty.status)
        assertEquals("credential-missing", legacyEmpty.reason)
        assertNull(legacyEmpty.cookie)
    }

    /** error 仅接受共享错误原因码，其他状态或未知原因归一为 bridge-error */
    @Test
    fun errorReasonsUseWhitelistAndBridgeErrorFallback() {
        val accepted = listOf("webview-unavailable", "navigation-blocked", "credential-missing", "bridge-error")
        accepted.forEach { reason ->
            val result =
                PlatformLoginBridgePolicy.resolve(
                    true,
                    extras("error", reason, null, "MUSIC_U=top-secret"),
                )
            assertEquals(reason, result.reason)
            assertEquals("error", result.status)
            assertNull(result.cookie)
        }
        listOf("completed", "user-canceled", "login-timeout", "unsupported-platform", "token=secret", "")
            .forEach { reason ->
                val result = PlatformLoginBridgePolicy.resolve(true, extras("error", reason, null, "secret"))
                assertEquals("error", result.status)
                assertEquals("bridge-error", result.reason)
                assertNull(result.cookie)
                assertFalse(result.message.contains("secret"))
                assertFalse(result.message.contains("token", ignoreCase = true))
            }
        val blankReason = PlatformLoginBridgePolicy.resolve(true, extras("error", "  "))
        assertEquals("bridge-error", blankReason.reason)
        assertTrue(blankReason.message.isNotBlank())
    }

    /** 原生文案压为单行并限长，空文案回退到共享固定说明 */
    @Test
    fun nativeMessageIsSingleLineBoundedAndSafeFallback() {
        val multiline =
            PlatformLoginBridgePolicy.resolve(
                true,
                extras("error", "credential-missing", "第一行\r\n\r\n第二行\t  结束"),
            )
        assertEquals("第一行 第二行 结束", multiline.message)
        assertFalse(multiline.message.contains("\n"))
        assertFalse(multiline.message.contains("\r"))
        assertFalse(multiline.message.contains("\t"))

        val long =
            PlatformLoginBridgePolicy.resolve(
                true,
                extras("error", "bridge-error", "说明".repeat(200)),
            )
        assertEquals(160, long.message.length)
        assertTrue(long.message.endsWith("…"))

        val blank =
            PlatformLoginBridgePolicy.resolve(
                true,
                extras("canceled", "user-canceled", " \r\n\t "),
            )
        assertEquals(PlatformLoginFlowPolicy.terminalMessage("canceled", "user-canceled"), blank.message)
        assertTrue(blank.message.isNotBlank())
    }
}
