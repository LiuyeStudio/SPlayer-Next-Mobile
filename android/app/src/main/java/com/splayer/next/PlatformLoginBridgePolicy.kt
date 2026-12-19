package com.splayer.next

/**
 * 回传给 Capacitor JS 的归一化网页登录终态
 *
 * toString 刻意省略 cookie，避免诊断日志意外记录凭据
 */
class PlatformLoginBridgeResult(
    /** 共享登录状态 */
    val status: String,
    /** 共享原因码 */
    val reason: String,
    /** 可选的脱敏展示文案 */
    val message: String,
    /** 仅成功时携带的已校验 cookie 串 */
    val cookie: String? = null,
) {
    /**
     * 只暴露不含凭据的终态字段
     * @returns 不包含 cookie 的诊断表示
     */
    override fun toString(): String = "PlatformLoginBridgeResult(status=$status, reason=$reason)"
}

/** 把原生 Activity 结果归一为稳定 JS 契约，并隔离旧版 canceled/cookie 返回值 */
object PlatformLoginBridgePolicy {
    const val STATUS_SUCCESS = "success"
    const val STATUS_CANCELED = "canceled"
    const val STATUS_TIMEOUT = "timeout"
    const val STATUS_ERROR = "error"
    const val STATUS_UNSUPPORTED = "unsupported"

    const val REASON_COMPLETED = "completed"
    const val REASON_USER_CANCELED = "user-canceled"
    const val REASON_LOGIN_TIMEOUT = "login-timeout"
    const val REASON_WEBVIEW_UNAVAILABLE = "webview-unavailable"
    const val REASON_NAVIGATION_BLOCKED = "navigation-blocked"
    const val REASON_CREDENTIAL_MISSING = "credential-missing"
    const val REASON_BRIDGE_ERROR = "bridge-error"
    const val REASON_UNSUPPORTED_PLATFORM = "unsupported-platform"

    const val EXTRA_STATUS = "platformLoginStatus"
    const val EXTRA_REASON = "platformLoginReason"
    const val EXTRA_MESSAGE = "platformLoginMessage"
    const val EXTRA_COOKIE = "cookie"

    private val errorReasons =
        setOf(
            REASON_WEBVIEW_UNAVAILABLE,
            REASON_NAVIGATION_BLOCKED,
            REASON_CREDENTIAL_MISSING,
            REASON_BRIDGE_ERROR,
        )

    private const val MAX_MESSAGE_LENGTH = 160

    /**
     * 归一化 Activity 返回值，非成功终态绝不携带 cookie
     *
     * 新版本所有终态都是 RESULT_OK 加 extras；旧版本仅以非 RESULT_OK 表示取消，以 cookie 表示成功
     * @param ok - Activity 结果是否为 RESULT_OK
     * @param extras - 从结果 Intent 读取的字符串字段
     * @returns 含稳定 status、reason、message，且仅成功时含 cookie 的结果
     */
    fun resolve(ok: Boolean, extras: Map<String, String?>): PlatformLoginBridgeResult {
        if (!ok) return outcome(STATUS_CANCELED, REASON_USER_CANCELED)

        val rawStatus = extras[EXTRA_STATUS]?.trim().orEmpty()
        if (rawStatus.isEmpty()) return resolveLegacy(extras)
        val rawReason = extras[EXTRA_REASON]?.trim().orEmpty()
        return when (rawStatus) {
            STATUS_SUCCESS -> {
                val cookie = extras[EXTRA_COOKIE]?.trim().orEmpty()
                if (cookie.isEmpty()) {
                    outcome(STATUS_ERROR, REASON_CREDENTIAL_MISSING)
                } else {
                    outcome(STATUS_SUCCESS, REASON_COMPLETED, extras[EXTRA_MESSAGE], cookie)
                }
            }
            STATUS_CANCELED -> outcome(STATUS_CANCELED, REASON_USER_CANCELED, extras[EXTRA_MESSAGE])
            STATUS_TIMEOUT -> outcome(STATUS_TIMEOUT, REASON_LOGIN_TIMEOUT, extras[EXTRA_MESSAGE])
            STATUS_UNSUPPORTED ->
                outcome(STATUS_UNSUPPORTED, REASON_UNSUPPORTED_PLATFORM, extras[EXTRA_MESSAGE])
            STATUS_ERROR -> {
                val reason = rawReason.takeIf(errorReasons::contains) ?: REASON_BRIDGE_ERROR
                outcome(STATUS_ERROR, reason, extras[EXTRA_MESSAGE])
            }
            else -> outcome(STATUS_ERROR, REASON_BRIDGE_ERROR)
        }
    }

    /**
     * 兼容旧版只返回 cookie 或非 RESULT_OK 的取消结果
     * @param extras - 旧版 Activity 结果字段
     * @returns 有 cookie 时为成功，否则为缺少凭据
     */
    private fun resolveLegacy(extras: Map<String, String?>): PlatformLoginBridgeResult {
        val cookie = extras[EXTRA_COOKIE]?.trim().orEmpty()
        return if (cookie.isEmpty()) {
            outcome(STATUS_ERROR, REASON_CREDENTIAL_MISSING)
        } else {
            outcome(STATUS_SUCCESS, REASON_COMPLETED, cookie = cookie)
        }
    }

    /**
     * 用固定终态与原因生成脱敏结果
     * @param status - 归一化登录状态
     * @param reason - 归一化原因码
     * @param rawMessage - 原生提供的可选脱敏文案
     * @param cookie - 仅成功时传入的已校验凭据
     * @returns 可直接解析给 JS 的终态
     */
    private fun outcome(
        status: String,
        reason: String,
        rawMessage: String? = null,
        cookie: String? = null,
    ): PlatformLoginBridgeResult {
        val fallback = PlatformLoginFlowPolicy.terminalMessage(status, reason)
        val message = normalizeMessage(rawMessage, fallback)
        return PlatformLoginBridgeResult(status, reason, message, if (status == STATUS_SUCCESS) cookie else null)
    }

    /**
     * 将展示文案压成单行并限长，空值回退到固定脱敏说明
     * @param rawMessage - 原生提供的可选展示文案
     * @param fallback - 固定安全说明
     * @returns 可展示的单行文案
     */
    private fun normalizeMessage(rawMessage: String?, fallback: String): String {
        val text =
            rawMessage.orEmpty()
                .replace(Regex("[\\r\\n\\t]+"), " ")
                .replace(Regex("\\s{2,}"), " ")
                .trim()
        if (text.isEmpty()) return fallback
        return if (text.length > MAX_MESSAGE_LENGTH) text.take(MAX_MESSAGE_LENGTH - 1) + "…" else text
    }
}
