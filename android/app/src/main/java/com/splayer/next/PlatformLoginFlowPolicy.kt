package com.splayer.next

/** 原生登录页收到的纯页面阶段事件 */
data class PlatformLoginPageEvent(
    val phase: String,
    val reason: String?,
)

/**
 * 网页登录的终态码、超时时间、页面消息校验与脱敏反馈文案
 *
 * 页面消息只影响原生提示与凭证收集时机，任何凭据仍由原生从官方 CookieManager 读取并校验
 */
object PlatformLoginFlowPolicy {
    /** 无成功结果时允许登录页停留的最长时间 */
    const val LOGIN_TIMEOUT_MS = 90_000L

    /** 页面报告登录已提交后，等待原生读取到完整凭证的宽限时间 */
    const val CREDENTIAL_GRACE_MS = 12_000L

    /** 与 shared/types/platformLogin.ts 对齐的页面消息类型 */
    const val PAGE_MESSAGE_TYPE = "splayer-platform-login"

    /** 原生注入到官方页面的 WebMessageListener 对象名 */
    const val PAGE_MESSAGE_OBJECT = "splayerPlatformLogin"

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

    private val phases = setOf("ready", "returning", "blocked", "error")

    private val reasons =
        setOf(
            REASON_COMPLETED,
            REASON_USER_CANCELED,
            REASON_LOGIN_TIMEOUT,
            REASON_WEBVIEW_UNAVAILABLE,
            REASON_NAVIGATION_BLOCKED,
            REASON_CREDENTIAL_MISSING,
            REASON_BRIDGE_ERROR,
            REASON_UNSUPPORTED_PLATFORM,
        )

    private val pageErrorReasons =
        setOf(
            REASON_WEBVIEW_UNAVAILABLE,
            REASON_NAVIGATION_BLOCKED,
            REASON_CREDENTIAL_MISSING,
            REASON_BRIDGE_ERROR,
        )

    /**
     * 校验并规范化官方页面发来的阶段消息
     * @param type - 消息 type 字段
     * @param phase - 消息 phase 字段
     * @param reason - 可选的共享原因码
     * @param sourceOrigin - WebView 报告的来源，或主帧当前地址的来源
     * @param spec - 当前平台配置
     * @returns 合法事件，类型、阶段或来源不合法时为 null
     */
    fun parsePageEvent(
        type: String?,
        phase: String?,
        reason: String?,
        sourceOrigin: String,
        spec: PlatformLoginSpec,
    ): PlatformLoginPageEvent? {
        if (type != PAGE_MESSAGE_TYPE) return null
        if (phase !in phases) return null
        if (!PlatformLoginWebPolicy.isAllowedOrigin(spec, sourceOrigin)) return null
        val normalizedReason =
            when (phase) {
                "returning" -> reason?.takeIf { it == REASON_COMPLETED }
                "blocked" -> reason?.takeIf { it == REASON_USER_CANCELED || it == REASON_NAVIGATION_BLOCKED }
                "error" -> reason?.takeIf { it in pageErrorReasons }
                else -> null
            }
        return PlatformLoginPageEvent(phase.orEmpty(), normalizedReason)
    }

    /**
     * 把页面 error 事件的原因限制为原生可安全回传的错误枚举
     * @param event - 已通过校验的 error 事件
     * @returns 共享原因码，缺省或未知时归为 bridge-error
     */
    fun pageErrorReason(event: PlatformLoginPageEvent): String =
        event.reason?.takeIf { it in pageErrorReasons } ?: REASON_BRIDGE_ERROR

    /**
     * 区分脚本观察到的登录弹窗关闭与自动点击入口失败
     * @param event - 已通过校验的 blocked 事件
     * @returns user-canceled、navigation-blocked 或其他 bridge-error
     */
    fun pageBlockedReason(event: PlatformLoginPageEvent): String =
        event.reason?.takeIf { it == REASON_USER_CANCELED || it == REASON_NAVIGATION_BLOCKED }
            ?: REASON_BRIDGE_ERROR

    /**
     * 生成平台开始加载时的顶部状态文案
     * @param label - 平台展示名
     * @returns 不含凭据的提示
     */
    fun openingMessage(label: String): String = "正在打开${label}登录页…"

    /**
     * 生成页面加载进度文案
     * @param percent - 0 到 100 的进度
     * @returns 不含凭据的提示
     */
    fun loadingMessage(percent: Int): String = "正在加载登录页 ${percent.coerceIn(0, 100)}%"

    /**
     * 生成等待用户操作及关闭倒计时的文案
     * @param remainingSeconds - 距离登录超时的剩余秒数
     * @returns 不含凭据的提示
     */
    fun awaitingMessage(remainingSeconds: Long): String =
        "请在网页内完成登录 · 剩余 ${remainingSeconds.coerceAtLeast(0)} 秒"

    /**
     * 生成页面已提交登录后提取凭证的文案
     * @returns 不含凭据的提示
     */
    fun returningMessage(): String = "登录已提交，正在获取登录凭证…"

    /**
     * 生成非法导航被拦截后的文案
     * @param remainingSeconds - 距离登录超时的剩余秒数
     * @returns 不含凭据的提示
     */
    fun blockedMessage(remainingSeconds: Long): String =
        "已拦截非官方地址，请继续在官方页面内登录 · 剩余 ${remainingSeconds.coerceAtLeast(0)} 秒"

    /**
     * 生成登录弹窗被关闭但未读取到凭证的提示，页面保持可手动重试
     * @param remainingSeconds - 距离登录超时的剩余秒数
     * @returns 不含凭据的提示
     */
    fun popupClosedMessage(remainingSeconds: Long): String =
        "登录弹窗已关闭，可在官方页面内重新点击登录 · 剩余 ${remainingSeconds.coerceAtLeast(0)} 秒"

    /**
     * 生成终态给界面展示的脱敏文案
     * @param status - 共享登录状态
     * @param reason - 共享原因码
     * @returns 稳定且不含 cookie 或 token 的说明
     */
    fun terminalMessage(status: String, reason: String): String =
        when {
            status == STATUS_SUCCESS && reason == REASON_COMPLETED -> "登录成功，正在返回应用"
            status == STATUS_CANCELED && reason == REASON_USER_CANCELED -> "已取消登录"
            status == STATUS_TIMEOUT && reason == REASON_LOGIN_TIMEOUT -> "登录超时，请重新打开登录页后重试"
            status == STATUS_UNSUPPORTED && reason == REASON_UNSUPPORTED_PLATFORM -> "暂不支持该平台的网页登录"
            reason == REASON_WEBVIEW_UNAVAILABLE -> "登录页加载失败，请检查网络后重试"
            reason == REASON_NAVIGATION_BLOCKED -> "登录页访问了非官方地址，已拦截，请重新打开登录页"
            reason == REASON_CREDENTIAL_MISSING -> "未获取到有效的登录凭证，请重新登录"
            reason == REASON_BRIDGE_ERROR -> "登录页状态同步失败，请重试"
            else -> "登录未能完成，请重试"
        }
}
