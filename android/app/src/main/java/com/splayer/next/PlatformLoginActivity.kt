package com.splayer.next

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.SystemClock
import android.text.TextUtils
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.updatePadding
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom

/** 在同一个 WebView 中承载平台官方登录页，并在官方回跳后自动回传有效会话 cookie */
class PlatformLoginActivity : Activity() {
    companion object {
        /** 平台标识参数 */
        const val EXTRA_PLATFORM = "platform"

        /** 登录成功后回传的 cookie 串 */
        const val EXTRA_RESULT_COOKIE = "cookie"

        /** 所有终态都会回传的共享登录状态 */
        const val EXTRA_RESULT_STATUS = "platformLoginStatus"

        /** 所有终态都会回传的共享原因码 */
        const val EXTRA_RESULT_REASON = "platformLoginReason"

        /** 可选的脱敏说明，不含 cookie 或 token */
        const val EXTRA_RESULT_MESSAGE = "platformLoginMessage"

        const val STATUS_SUCCESS = PlatformLoginFlowPolicy.STATUS_SUCCESS
        const val STATUS_CANCELED = PlatformLoginFlowPolicy.STATUS_CANCELED
        const val STATUS_TIMEOUT = PlatformLoginFlowPolicy.STATUS_TIMEOUT
        const val STATUS_ERROR = PlatformLoginFlowPolicy.STATUS_ERROR
        const val STATUS_UNSUPPORTED = PlatformLoginFlowPolicy.STATUS_UNSUPPORTED

        const val REASON_COMPLETED = PlatformLoginFlowPolicy.REASON_COMPLETED
        const val REASON_USER_CANCELED = PlatformLoginFlowPolicy.REASON_USER_CANCELED
        const val REASON_LOGIN_TIMEOUT = PlatformLoginFlowPolicy.REASON_LOGIN_TIMEOUT
        const val REASON_WEBVIEW_UNAVAILABLE = PlatformLoginFlowPolicy.REASON_WEBVIEW_UNAVAILABLE
        const val REASON_NAVIGATION_BLOCKED = PlatformLoginFlowPolicy.REASON_NAVIGATION_BLOCKED
        const val REASON_CREDENTIAL_MISSING = PlatformLoginFlowPolicy.REASON_CREDENTIAL_MISSING
        const val REASON_BRIDGE_ERROR = PlatformLoginFlowPolicy.REASON_BRIDGE_ERROR
        const val REASON_UNSUPPORTED_PLATFORM = PlatformLoginFlowPolicy.REASON_UNSUPPORTED_PLATFORM

        private const val TAG = "PlatformLogin"

        private const val COOKIE_POLL_INTERVAL_MS = 500L

        private const val THEME_READY_POLL_INTERVAL_MS = 32L

        private const val BLOCKED_NOTICE_INTERVAL_MS = 2_000L

        /** 同时可见的授权弹窗上限，超过时保留已有弹窗并拒绝新窗口 */
        private const val MAX_POPUP_WEBVIEWS = 4

        /** 旧 WebView 回退入口仅接收已序列化的脱敏阶段消息 */
        private const val FALLBACK_BRIDGE_NAME = "__splayerPlatformLoginNative"

        /** Chromium 的 ERR_ABORTED，Android SDK 未公开该错误码常量 */
        private const val WEBVIEW_ERROR_ABORTED = -3

        private const val LOGIN_TIMEOUT_MS = PlatformLoginFlowPolicy.LOGIN_TIMEOUT_MS

        private const val CREDENTIAL_GRACE_MS = PlatformLoginFlowPolicy.CREDENTIAL_GRACE_MS

        private const val DESKTOP_USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

    }

    private var webView: WebView? = null

    private var loginPageHost: FrameLayout? = null

    private var spec: PlatformLoginSpec? = null

    private var statusView: TextView? = null

    private var progressBar: ProgressBar? = null

    private var themeCover: View? = null

    private var awaitingThemeReady = false

    private var completed = false

    private var currentPageUrl: String? = null

    private var lastBlockedNotice = -BLOCKED_NOTICE_INTERVAL_MS

    private var loginDeadline = 0L

    private var returningDeadline = 0L

    private var pageReturning = false

    private var blockedReason: String? = null

    private var progressPercent = 0

    /** 每次登录会话独立生成，仅作为闭包参数注入脚本，不进入 Intent、视图属性或日志 */
    private val sessionNonce =
        ByteArray(16)
            .also { bytes -> SecureRandom().nextBytes(bytes) }
            .joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }

    /** 按 WebView 保存消息桥降级方式，生命周期不超过主页面及同时可见的授权弹窗 */
    private val bridges = mutableMapOf<WebView, PageBridgeState>()

    private data class PageBridgeState(
        val relayNeedsPageInjection: Boolean,
        val relayScript: String,
    )

    /** 旧 WebView 的私有消息入口，把页面校验后的阶段消息投递回主线程 */
    private inner class FallbackPageBridge(private val web: WebView) {
        /**
         * 接收旧 WebView 中脚本转发器序列化的阶段消息
         * @param payload - 仅含类型、阶段、原因与当前会话 nonce 的 JSON
         */
        @JavascriptInterface
        fun post(payload: String) {
            if (payload.length !in 1..4096) return
            mainHandler.post {
                if (completed || findPopup(web) == null && web !== webView) return@post
                handlePageMessage(payload, originOf(web.url), true)
            }
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())

    private val popups = mutableListOf<LoginPopup>()

    /** 保留官方脚本创建的真实二级窗口及其容器，直到页面关闭或本次登录结束 */
    private data class LoginPopup(
        val container: LinearLayout,
        val webView: WebView,
        val statusView: TextView,
        var notice: String? = null,
        var destroyed: Boolean = false,
    )

    private val loginTimeout = object : Runnable {
        /** 到达总时限仍未取得有效凭证时以明确超时原因关闭登录页 */
        override fun run() {
            if (completed || isFinishing || isDestroyed) return
            finishWithResult(STATUS_TIMEOUT, REASON_LOGIN_TIMEOUT)
        }
    }

    private val countdownTicker = object : Runnable {
        /** 每秒刷新剩余时间、弹窗关闭提示或提取凭证状态 */
        override fun run() {
            if (completed || isFinishing || isDestroyed) return
            refreshStatus()
            mainHandler.postDelayed(this, 1_000L)
        }
    }

    private val cookiePoller = object : Runnable {
        /** 在成功域或页面报告登录已提交后由原生复核凭据，同时执行凭证提取宽限 */
        override fun run() {
            val config = spec ?: return
            if (completed || isFinishing || isDestroyed) return
            val addresses =
                listOfNotNull(currentPageUrl) +
                    popups.mapNotNull { popup -> popup.webView.url }
            val shouldCheck =
                pageReturning ||
                    addresses.any { page -> PlatformLoginWebPolicy.isSuccessPage(config, page) }
            if (shouldCheck && checkCredentialAndFinish()) return
            if (
                pageReturning &&
                    returningDeadline > 0L &&
                    SystemClock.elapsedRealtime() >= returningDeadline
            ) {
                pageReturning = false
                refreshStatus()
            }
            mainHandler.postDelayed(this, COOKIE_POLL_INTERVAL_MS)
        }
    }

    /** 初始化顶部状态、官方登录 WebView 与原生超时控制 */
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val platform = intent.getStringExtra(EXTRA_PLATFORM).orEmpty()
        val config = PlatformLoginConfig.get(platform)
        if (config == null) {
            Log.w(TAG, "unsupported platform id=${platform.take(32)}")
            finishWithResult(STATUS_UNSUPPORTED, REASON_UNSUPPORTED_PLATFORM)
            return
        }
        spec = config
        loginDeadline = SystemClock.elapsedRealtime() + LOGIN_TIMEOUT_MS
        try {
            configureWindowAppearance()
            buildContent(config)
            configureWebView(config)
        } catch (error: Exception) {
            Log.e(TAG, "${config.id} login initialization failed: ${error.javaClass.simpleName}")
            finishWithResult(STATUS_ERROR, REASON_WEBVIEW_UNAVAILABLE)
            return
        }
        mainHandler.postDelayed(loginTimeout, LOGIN_TIMEOUT_MS)
        mainHandler.postDelayed(cookiePoller, COOKIE_POLL_INTERVAL_MS)
        mainHandler.postDelayed(countdownTicker, 1_000L)
        Log.i(TAG, "${config.id} login started timeoutMs=$LOGIN_TIMEOUT_MS")
    }

    /** 使用浅色系统栏并把输入法与刘海区域让给顶部状态和官方页面 */
    @Suppress("DEPRECATION")
    private fun configureWindowAppearance() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }
    }

    /**
     * 构建包含加载状态、取消入口、官方页面与细进度条的界面
     * @param config - 当前平台的登录配置，用于标题、提示与主题色
     */
    private fun buildContent(config: PlatformLoginSpec) {
        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()
        val pageColor =
            when (config.id) {
                "qqmusic", "kugou" -> Color.rgb(245, 246, 248)
                "migu" -> Color.rgb(255, 244, 248)
                else -> Color.WHITE
            }
        val accentColor =
            when (config.id) {
                "qqmusic", "kugou" -> Color.rgb(49, 194, 124)
                "migu" -> Color.rgb(235, 47, 130)
                else -> Color.rgb(45, 108, 223)
            }
        val root =
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundColor(pageColor)
            }
        val header =
            LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundColor(Color.WHITE)
                setPadding(dp(16), dp(6), dp(6), dp(6))
            }
        val titles =
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
            }
        val titleView =
            TextView(this).apply {
                text = "${config.label}登录"
                setTextColor(Color.rgb(17, 18, 20))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                typeface = android.graphics.Typeface.DEFAULT_BOLD
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
            }
        statusView =
            TextView(this).apply {
                text = PlatformLoginFlowPolicy.openingMessage(config.label)
                setTextColor(Color.rgb(95, 102, 112))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                maxLines = 3
                accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            }
        titles.addView(titleView)
        titles.addView(statusView)
        header.addView(
            titles,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
        )
        val cancelButton =
            TextView(this).apply {
                text = "取消"
                setTextColor(accentColor)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                gravity = Gravity.CENTER
                minHeight = dp(48)
                setPadding(dp(16), dp(10), dp(16), dp(10))
                setOnClickListener { cancelByUser() }
            }
        header.addView(
            cancelButton,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
        )
        root.addView(
            header,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
        )
        val page =
            FrameLayout(this).apply {
                setBackgroundColor(pageColor)
            }
        loginPageHost = page
        root.addView(
            page,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f),
        )
        val needsThemeCover = PlatformLoginWebPolicy.requiresThemeCover(config)
        val web = WebView(this)
        web.setBackgroundColor(pageColor)
        if (needsThemeCover) web.alpha = 0f
        page.addView(
            web,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
        webView = web
        if (needsThemeCover) {
            val cover = View(this).apply { setBackgroundColor(pageColor) }
            themeCover = cover
            page.addView(
                cover,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                ),
            )
        }
        progressBar =
            ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
                isIndeterminate = false
                max = 100
                progressTintList = ColorStateList.valueOf(accentColor)
                visibility = ProgressBar.VISIBLE
            }
        page.addView(
            progressBar,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(3),
                Gravity.TOP,
            ),
        )
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val safe =
                insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() or
                        WindowInsetsCompat.Type.displayCutout() or
                        WindowInsetsCompat.Type.ime(),
                )
            view.updatePadding(safe.left, safe.top, safe.right, safe.bottom)
            insets
        }
        setContentView(root)
    }

    /** 启用官方登录所需的脚本、第三方授权 cookie、页面桥与同页多窗口回跳 */
    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(config: PlatformLoginSpec) {
        val web = webView ?: return
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(web, true)
        val settings = web.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.loadsImagesAutomatically = true
        settings.javaScriptCanOpenWindowsAutomatically = true
        settings.setSupportMultipleWindows(true)
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        settings.setSupportZoom(false)
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        if (PlatformLoginWebPolicy.requiresThemeCover(config)) settings.textZoom = 100
        web.overScrollMode = View.OVER_SCROLL_NEVER
        web.isNestedScrollingEnabled = false
        web.isVerticalScrollBarEnabled = false
        web.isHorizontalScrollBarEnabled = false
        if (config.desktopUserAgent) settings.userAgentString = DESKTOP_USER_AGENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.safeBrowsingEnabled = true
        }
        updateViewportFor(config, config.loginUrl)
        installPageMessageBridge(web, config)
        installPlatformDocumentStart(web, config)
        web.webChromeClient =
            object : WebChromeClient() {
                /** 同步顶部细进度条，页面报告提取凭证时改为不定进度 */
                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                    val progress = newProgress.coerceIn(0, 100)
                    if (pageReturning) {
                        progressBar?.isIndeterminate = true
                        progressBar?.visibility = ProgressBar.VISIBLE
                        return
                    }
                    progressPercent = progress
                    progressBar?.isIndeterminate = false
                    progressBar?.progress = progress
                    progressBar?.visibility = if (progress >= 100) ProgressBar.GONE else ProgressBar.VISIBLE
                    if (completed) return
                    if (progress >= 100) refreshStatus() else updateStatus(progress)
                }

                /** 为 window.open 打开真正可见、可交互的授权覆盖层并保留 opener 生命周期 */
                override fun onCreateWindow(
                    view: WebView?,
                    isDialog: Boolean,
                    isUserGesture: Boolean,
                    resultMsg: Message?,
                ): Boolean = createPopupWindow(resultMsg)
            }
        web.webViewClient =
            object : WebViewClient() {
                /** 只放行显式官方 HTTPS 域，并为主帧同步视口和当前地址 */
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val target = request ?: return false
                    val url = target.url.toString()
                    val mainFrame = target.isForMainFrame
                    val config = spec ?: return true
                    if (mainFrame && PlatformLoginWebPolicy.isAllowedUrl(config, url)) {
                        currentPageUrl = url
                        updateViewportFor(config, url)
                    } else if (
                        !mainFrame &&
                            PlatformLoginWebPolicy.isAllowedUrl(config, url) &&
                            PlatformLoginWebPolicy.isKugouLoginReturn(config, url)
                    ) {
                        currentPageUrl = url
                    }
                    return !allowNavigation(target.url, mainFrame)
                }

                /** 兼容旧 WebView 回调，按主帧校验并同步状态 */
                @Suppress("DEPRECATION")
                override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                    val target = Uri.parse(url.orEmpty())
                    val config = spec ?: return true
                    if (PlatformLoginWebPolicy.isAllowedUrl(config, target.toString())) {
                        currentPageUrl = target.toString()
                        updateViewportFor(config, target.toString())
                    } else if (PlatformLoginWebPolicy.isKugouLoginReturn(config, target.toString())) {
                        currentPageUrl = target.toString()
                    }
                    return !allowNavigation(target, true)
                }

                /** 页面开始加载时记录官方主帧地址、重置提示并选择对应视口 */
                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    val config = spec ?: return
                    if (completed) return
                    val target = url.orEmpty()
                    if (target.isNotEmpty() && PlatformLoginWebPolicy.isAllowedUrl(config, target)) {
                        currentPageUrl = target
                        updateViewportFor(config, target)
                    }
                    blockedReason = null
                    progressPercent = 0
                    if (pageReturning) {
                        showReturningStatus()
                    } else {
                        progressBar?.isIndeterminate = false
                        progressBar?.progress = 0
                        progressBar?.visibility = ProgressBar.VISIBLE
                        updateStatus(0)
                    }
                    injectRelayIfNeeded(view)
                    requestThemeReveal(config)
                }

                /** 页面首帧提交后尽早补齐无文档起始脚本支持时的自定义事件转发 */
                override fun onPageCommitVisible(view: WebView?, url: String?) {
                    super.onPageCommitVisible(view, url)
                    if (completed) return
                    injectRelayIfNeeded(view)
                    spec?.let { requestThemeReveal(it) }
                }

                /** 每个官方主帧都运行状态脚本与已实测的首页适配，随后刷新状态和主题遮罩 */
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    val config = spec ?: return
                    if (completed) return
                    val target = url.orEmpty()
                    val official = PlatformLoginWebPolicy.isAllowedUrl(config, target)
                    if (official) currentPageUrl = target
                    progressPercent = 100
                    if (!pageReturning) {
                        progressBar?.isIndeterminate = false
                        progressBar?.progress = 100
                        progressBar?.visibility = ProgressBar.GONE
                    }
                    refreshStatus()
                    injectRelayIfNeeded(view)
                    requestThemeReveal(config)
                    if (!official) return
                    injectPlatformScripts(view, config, target)
                }

                /** 主帧网络失败时给出明确错误终态，忽略用户返回造成的主动中止 */
                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?,
                ) {
                    super.onReceivedError(view, request, error)
                    if (completed || request?.isForMainFrame != true) return
                    val code = error?.errorCode ?: return
                    if (code == WEBVIEW_ERROR_ABORTED) return
                    Log.w(TAG, "${spec?.id ?: "unknown"} main frame error code=$code")
                    finishWithResult(STATUS_ERROR, REASON_WEBVIEW_UNAVAILABLE)
                }

                /** 主文档返回 HTTP 错误时结束等待，不把不可用页面误报为登录成功域 */
                override fun onReceivedHttpError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    errorResponse: WebResourceResponse?,
                ) {
                    super.onReceivedHttpError(view, request, errorResponse)
                    if (completed || request?.isForMainFrame != true) return
                    val statusCode = errorResponse?.statusCode ?: return
                    if (statusCode < 400) return
                    Log.w(TAG, "${spec?.id ?: "unknown"} main frame http=$statusCode")
                    finishWithResult(STATUS_ERROR, REASON_WEBVIEW_UNAVAILABLE)
                }

                /** 任何 TLS 错误都停止加载，不以“继续访问”绕过官方证书校验 */
                override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                    handler?.cancel()
                    if (completed) return
                    Log.w(TAG, "${spec?.id ?: "unknown"} ssl error primary=${error?.primaryError}")
                    finishWithResult(
                        STATUS_ERROR,
                        REASON_WEBVIEW_UNAVAILABLE,
                        message = "登录页安全连接校验失败，已停止加载",
                    )
                }

                /** 渲染进程退出时回收本次登录并告知不可用，避免宿主应用被连带终止 */
                override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                    Log.w(TAG, "${spec?.id ?: "unknown"} renderer gone didCrash=${detail?.didCrash()}")
                    finishWithResult(STATUS_ERROR, REASON_WEBVIEW_UNAVAILABLE)
                    return true
                }
        }
        web.loadUrl(config.loginUrl)
    }

    /**
     * 在每个登录 WebView 的文档起始阶段安装带会话 nonce 的官方状态与回传脚本
     * @param web - 主登录页或可见授权弹窗
     * @param config - 当前平台登录配置
     */
    private fun installPlatformDocumentStart(web: WebView, config: PlatformLoginSpec) {
        val script = PlatformLoginScripts.documentStartScript(config.id, sessionNonce)
        val origins = PlatformLoginScripts.documentStartOrigins(config.id)
        val supported = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        Log.i(
            TAG,
            "documentStart ${config.id} supported=$supported origins=$origins length=${script.length}",
        )
        if (script.isNotEmpty() && supported) {
            WebViewCompat.addDocumentStartJavaScript(web, script, origins)
        }
    }

    /**
     * 在官方页面完成后补齐该平台状态脚本与首页适配，全部沿用同一会话 nonce
     * @param web - 主登录页或可见授权弹窗
     * @param config - 当前平台登录配置
     * @param url - 已通过官方来源校验的页面地址
     */
    private fun injectPlatformScripts(web: WebView?, config: PlatformLoginSpec, url: String) {
        if (web == null) return
        val statusScript = PlatformLoginScripts.statusScript(config.id, sessionNonce)
        if (PlatformLoginWebPolicy.shouldAdaptPopup(config, url)) {
            val adaptation = PlatformLoginScripts.forPlatform(config.id, sessionNonce)
            if (adaptation.isNotEmpty() && adaptation != statusScript) {
                web.evaluateJavascript(adaptation, null)
            }
        }
        if (statusScript.isNotEmpty()) {
            web.evaluateJavascript(statusScript, null)
        }
    }

    /**
     * 安装官方页消息桥，并把页面自定义事件或跨 frame 消息转发到原生通道
     *
     * 只有官方来源会注入对象与转发脚本；老 WebView 没有原生监听时退回带 nonce 的私有原生入口
     * @param web - 当前登录 WebView
     * @param config - 目标平台配置
     */
    private fun installPageMessageBridge(web: WebView, config: PlatformLoginSpec) {
        val rules = PlatformLoginWebPolicy.allowedOriginRules(config)
        var nativeReady = false
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            try {
                WebViewCompat.addWebMessageListener(
                    web,
                    PlatformLoginFlowPolicy.PAGE_MESSAGE_OBJECT,
                    rules,
                    object : WebViewCompat.WebMessageListener {
                        /** 原生回调已有官方来源信息，只接受字符串消息并立即做策略校验 */
                        override fun onPostMessage(
                            webView: WebView,
                            message: WebMessageCompat,
                            sourceOrigin: Uri,
                            isMainFrame: Boolean,
                            replyProxy: JavaScriptReplyProxy,
                        ) {
                            if (completed) return
                            val raw = message.data as? String ?: return
                            handlePageMessage(raw, sourceOrigin.toString(), isMainFrame)
                        }
                    },
                )
                nativeReady = true
            } catch (error: Exception) {
                Log.w(TAG, "${config.id} page listener unavailable: ${error.javaClass.simpleName}")
            }
        }
        if (nativeReady) {
            bridges.remove(web)
            Log.i(
                TAG,
                "${config.id} page bridge native=true fallback=false relayDeferred=false rules=${rules.size}",
            )
            return
        }
        val fallbackReady = try {
            web.addJavascriptInterface(FallbackPageBridge(web), FALLBACK_BRIDGE_NAME)
            true
        } catch (error: Exception) {
            Log.w(TAG, "${config.id} page fallback unavailable: ${error.javaClass.simpleName}")
            false
        }
        if (!fallbackReady) {
            bridges.remove(web)
            return
        }
        val relay = buildRelayScript()
        var deferred = false
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            try {
                WebViewCompat.addDocumentStartJavaScript(web, relay, rules)
            } catch (error: Exception) {
                deferred = true
                Log.w(TAG, "${config.id} page relay document start failed: ${error.javaClass.simpleName}")
            }
        } else {
            deferred = true
        }
        bridges[web] = PageBridgeState(deferred, relay)
        Log.i(
            TAG,
            "${config.id} page bridge native=false fallback=true relayDeferred=$deferred rules=${rules.size}",
        )
    }

    /**
     * 为旧 WebView 构造只向原生回退入口发送的私有对象脚本
     * @returns 可注入文档起始或页面完成回调的幂等 JavaScript
     */
    private fun buildRelayScript(): String {
        val objectName = PlatformLoginFlowPolicy.PAGE_MESSAGE_OBJECT
        val messageType = PlatformLoginFlowPolicy.PAGE_MESSAGE_TYPE
        val fallbackName = FALLBACK_BRIDGE_NAME
        val nonce = JSONObject.quote(sessionNonce)
        return """
            (function () {
              if (window.__splayerPlatformLoginRelay) return;
              try {
                var root = window;
                var raw = root["$fallbackName"];
                if (!raw || typeof raw.post !== "function") return;
                var parse = JSON.parse.bind(JSON);
                var stringify = JSON.stringify.bind(JSON);
                var freeze = Object.freeze.bind(Object);
                var define = Object.defineProperty.bind(Object);
                var nativePost = raw.post.bind(raw);
                var OBJECT = "$objectName";
                var TYPE = "$messageType";
                var NONCE = $nonce;
                function sanitized(data) {
                  try {
                    if (!data || typeof data !== "object" || data.type !== TYPE) return null;
                    if (typeof data.phase !== "string") return null;
                    if (data.nonce !== NONCE) return null;
                    var clean = { type: TYPE, phase: data.phase, nonce: NONCE };
                    if (typeof data.reason === "string") clean.reason = data.reason;
                    return clean;
                  } catch (error) {
                    return null;
                  }
                }
                var fallback = freeze({
                  postMessage: function (payload) {
                    try {
                      var data = typeof payload === "string" ? parse(payload) : payload;
                      var clean = sanitized(data);
                      if (!clean) return;
                      nativePost(stringify(clean));
                    } catch (error) {}
                  }
                });
                define(root, OBJECT, { value: fallback, writable: false, configurable: false });
                define(root, "__splayerPlatformLoginRelay", { value: true, writable: false, configurable: false });
                try {
                  delete root["$fallbackName"];
                } catch (ignored) {}
              } catch (error) {}
            })();
        """.trimIndent()
    }

    /**
     * 在缺少文档起始脚本支持时补注入幂等的页面事件转发器
     * @param web - 当前官方页面 WebView
     */
    private fun injectRelayIfNeeded(web: WebView?) {
        if (completed || web == null) return
        val state = bridges[web] ?: return
        if (!state.relayNeedsPageInjection) return
        web.evaluateJavascript(state.relayScript, null)
    }

    /**
     * 解析原生桥收到的 JSON 并交给纯策略校验官方来源、类型、阶段与原因
     * @param raw - 页面发送的字符串
     * @param sourceOrigin - WebView 或主帧队列报告的实际来源
     * @param isMainFrame - 是否来自主帧，仅用于诊断
     */
    private fun handlePageMessage(raw: String, sourceOrigin: String, isMainFrame: Boolean) {
        if (completed) return
        val config = spec ?: return
        val payload = try {
            JSONObject(raw)
        } catch (_: Exception) {
            Log.w(TAG, "${config.id} page message ignored: malformed json")
            return
        }
        val actualNonce = optionalString(payload, "nonce").orEmpty()
        val expectedNonce = sessionNonce.toByteArray(Charsets.UTF_8)
        val receivedNonce = actualNonce.toByteArray(Charsets.UTF_8)
        if (!MessageDigest.isEqual(expectedNonce, receivedNonce)) {
            Log.w(TAG, "${config.id} page message ignored: bad nonce")
            return
        }
        val event = PlatformLoginFlowPolicy.parsePageEvent(
            optionalString(payload, "type"),
            optionalString(payload, "phase"),
            optionalString(payload, "reason"),
            sourceOrigin,
            config,
        )
        if (event == null) {
            Log.w(TAG, "${config.id} page message ignored: invalid phase or source mainFrame=$isMainFrame")
            return
        }
        Log.i(TAG, "${config.id} page phase=${event.phase} mainFrame=$isMainFrame")
        when (event.phase) {
            "ready" -> onPageReady()
            "returning" -> onPageReturning()
            "blocked" -> onPageBlocked(event)
            "error" -> Log.w(TAG, "${config.id} non-terminal page error code=${event.reason}")
        }
    }

    /**
     * 读取 JSON 中可选的字符串字段，非字符串或 null 视为缺省
     * @param payload - 已解析的页面消息
     * @param name - 字段名
     * @returns 非空字符串或 null
     */
    private fun optionalString(payload: JSONObject, name: String): String? {
        if (!payload.has(name) || payload.isNull(name)) return null
        return (payload.opt(name) as? String)?.takeIf { it.isNotEmpty() }
    }

    /** 处理官方页面就绪提示，撤下首帧遮罩但不清除任何尚未完成的凭证等待 */
    private fun onPageReady() {
        if (completed) return
        blockedReason = null
        if (awaitingThemeReady) revealThemeNow()
        refreshStatus()
    }

    /** 处理页面已提交登录的提示，原生复核成功优先，否则限时等待完整凭证 */
    private fun onPageReturning() {
        if (completed) return
        if (checkCredentialAndFinish()) return
        blockedReason = null
        if (!pageReturning && returningDeadline == 0L) {
            pageReturning = true
            returningDeadline = SystemClock.elapsedRealtime() + CREDENTIAL_GRACE_MS
            Log.i(TAG, "${spec?.id ?: "unknown"} credential grace started ms=$CREDENTIAL_GRACE_MS")
        }
        if (pageReturning) showReturningStatus() else refreshStatus()
    }

    /**
     * 处理弹窗关闭或入口疑似被拦截，先复核原生凭据，不能把提示当成成功或强制取消
     * @param event - 已通过来源校验的 blocked 事件
     */
    private fun onPageBlocked(event: PlatformLoginPageEvent) {
        if (completed) return
        if (checkCredentialAndFinish()) return
        blockedReason = PlatformLoginFlowPolicy.pageBlockedReason(event)
        refreshStatus()
    }

    /** 切换为提取凭证文案与不定进度，重复消息不会重置宽限计时 */
    private fun showReturningStatus() {
        if (completed || !pageReturning) return
        progressBar?.isIndeterminate = true
        progressBar?.visibility = ProgressBar.VISIBLE
        updateStatus(PlatformLoginFlowPolicy.returningMessage())
    }

    /**
     * 按当前阶段刷新顶部文案，阻塞或关闭提示优先于进度与倒计时
     */
    private fun refreshStatus() {
        if (completed) return
        if (pageReturning) {
            showReturningStatus()
            return
        }
        progressBar?.isIndeterminate = false
        val remaining = remainingSeconds()
        val message =
            when (blockedReason) {
                REASON_USER_CANCELED -> PlatformLoginFlowPolicy.popupClosedMessage(remaining)
                REASON_NAVIGATION_BLOCKED -> PlatformLoginFlowPolicy.blockedMessage(remaining)
                else ->
                    if (progressPercent < 100) {
                        PlatformLoginFlowPolicy.loadingMessage(progressPercent)
                    } else {
                        PlatformLoginFlowPolicy.awaitingMessage(remaining)
                    }
            }
        updateStatus(message)
    }

    /**
     * 更新顶部状态文案
     * @param message - 脱敏、不可点击的状态提示
     */
    private fun updateStatus(message: String) {
        statusView?.text = message
    }

    /**
     * 更新加载进度提示，仅在没有更高优先级阻塞提示时覆盖状态
     * @param percent - 0 到 100 的页面加载进度
     */
    private fun updateStatus(percent: Int) {
        if (blockedReason == null) updateStatus(PlatformLoginFlowPolicy.loadingMessage(percent))
    }

    /**
     * 计算登录总时限的剩余整秒数
     * @returns 不小于 0 的剩余秒数
     */
    private fun remainingSeconds(): Long {
        val remaining = loginDeadline - SystemClock.elapsedRealtime()
        return if (remaining <= 0L) 0L else (remaining + 999L) / 1_000L
    }

    /**
     * 在主题脚本确认接管画面之前保留不透明底色，避免首帧露出平台原页
     * @param config - 当前平台配置
     */
    private fun requestThemeReveal(config: PlatformLoginSpec) {
        if (!PlatformLoginWebPolicy.requiresThemeCover(config) || themeCover?.visibility != View.VISIBLE) return
        if (awaitingThemeReady || completed || isFinishing || isDestroyed) return
        awaitingThemeReady = true
        awaitThemeReady(config)
    }

    /**
     * 通过顶层脚本写入的就绪标记或官方页面桥的 ready 消息撤下首帧遮罩
     * @param config - 当前平台配置
     */
    private fun awaitThemeReady(config: PlatformLoginSpec) {
        val cover = themeCover
        val web = webView
        if (cover?.visibility != View.VISIBLE || web == null || completed || isDestroyed) {
            awaitingThemeReady = false
            return
        }
        web.evaluateJavascript(
            "(window.__splayerOfficialLoginReady === '${config.id}')",
        ) { value ->
            if (value == "true") {
                revealThemeNow()
            } else if (!completed && !isFinishing && !isDestroyed) {
                mainHandler.postDelayed({ awaitThemeReady(config) }, THEME_READY_POLL_INTERVAL_MS)
            }
        }
    }

    /** 显示已接管画面的 WebView 并撤下主题遮罩，可重复调用 */
    private fun revealThemeNow() {
        val cover = themeCover ?: return
        if (cover.visibility != View.VISIBLE) {
            awaitingThemeReady = false
            return
        }
        webView?.alpha = 1f
        cover.visibility = View.GONE
        awaitingThemeReady = false
    }

    /**
     * 按当前官方地址切换桌面手机视口与移动站默认视口
     * @param config - 平台配置
     * @param url - 即将加载的主帧地址
     */
    private fun updateViewportFor(config: PlatformLoginSpec, url: String) {
        val web = webView ?: return
        val desktopPhoneLayout = PlatformLoginWebPolicy.usesDesktopPhoneLayout(config, url)
        val wide = !desktopPhoneLayout
        if (web.settings.useWideViewPort != wide) {
            web.settings.useWideViewPort = wide
            web.settings.loadWithOverviewMode = wide
        }
    }

    /**
     * 校验主帧或 iframe 导航，阻止所有非官方 HTTPS 地址离开当前 Activity
     * @param uri - 目标地址
     * @param mainFrame - 是否为主帧导航
     * @returns 是否允许 WebView 继续加载
     */
    private fun allowNavigation(uri: Uri, mainFrame: Boolean): Boolean {
        val config = spec ?: return false
        val url = uri.toString()
        if (PlatformLoginWebPolicy.isInternalUrl(url)) return true
        if (PlatformLoginWebPolicy.isAllowedUrl(config, url)) return true
        if (!mainFrame && PlatformLoginWebPolicy.isAllowedEmbeddedUrl(config, url)) return true
        notifyBlocked(config, url, mainFrame)
        return false
    }

    /**
     * 为 window.open 创建覆盖在登录页上方的可见授权窗口，保持真实 opener 与容器生命周期
     * @param resultMsg - WebView 要求填充的多窗口结果消息
     * @returns 是否已创建并接管新窗口
     */
    private fun createPopupWindow(resultMsg: Message?): Boolean {
        if (completed || resultMsg == null) return false
        val config = spec ?: return false
        val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
        val host = loginPageHost ?: return false
        if (popups.size >= MAX_POPUP_WEBVIEWS) {
            Toast.makeText(this, "授权窗口已达上限，请先返回并关闭已有窗口", Toast.LENGTH_SHORT).show()
            return false
        }
        val popupWeb = try {
            WebView(this)
        } catch (error: Exception) {
            Log.w(TAG, "${config.id} popup webview unavailable: ${error.javaClass.simpleName}")
            finishWithResult(STATUS_ERROR, REASON_WEBVIEW_UNAVAILABLE)
            return false
        }
        val accentColor =
            when (config.id) {
                "qqmusic", "kugou" -> Color.rgb(49, 194, 124)
                "migu" -> Color.rgb(235, 47, 130)
                else -> Color.rgb(45, 108, 223)
            }
        val header =
            LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundColor(Color.WHITE)
                setPadding(6, 6, 16, 6)
            }
        val backButton =
            TextView(this).apply {
                text = "返回"
                setTextColor(accentColor)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                gravity = Gravity.CENTER
                minHeight = (48 * resources.displayMetrics.density).toInt()
                setPadding((16 * resources.displayMetrics.density).toInt(), 10, (16 * resources.displayMetrics.density).toInt(), 10)
            }
        val titles =
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
            }
        val titleView =
            TextView(this).apply {
                text = "${config.label}授权"
                setTextColor(Color.rgb(17, 18, 20))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                typeface = android.graphics.Typeface.DEFAULT_BOLD
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
            }
        val status = TextView(this).apply {
            text = "正在加载授权页面…"
            setTextColor(Color.rgb(95, 102, 112))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            maxLines = 3
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        titles.addView(titleView)
        titles.addView(status)
        header.addView(
            backButton,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
        )
        header.addView(
            titles,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
        )
        popupWeb.setBackgroundColor(Color.WHITE)
        val container =
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundColor(Color.WHITE)
                isClickable = true
            }
        container.addView(
            header,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
        )
        container.addView(
            popupWeb,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f),
        )
        val popup = LoginPopup(container, popupWeb, status)
        backButton.setOnClickListener { dismissPopup(popup) }
        return try {
            configurePopupWebView(popup, config)
            popups.add(popup)
            host.addView(
                container,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                ),
            )
            transport.webView = popupWeb
            resultMsg.sendToTarget()
            Log.i(TAG, "${config.id} popup opened count=${popups.size}")
            true
        } catch (error: Exception) {
            popups.remove(popup)
            (container.parent as? ViewGroup)?.removeView(container)
            destroyPopupNow(popup)
            Log.w(TAG, "${config.id} popup initialization failed: ${error.javaClass.simpleName}")
            finishWithResult(STATUS_ERROR, REASON_WEBVIEW_UNAVAILABLE)
            false
        }
    }

    /**
     * 启用可见授权弹窗的脚本、官方桥、同源 cookie 和嵌套窗口能力
     * @param popup - 已创建的授权弹窗
     * @param config - 当前平台登录配置
     */
    @SuppressLint("SetJavaScriptEnabled")
    private fun configurePopupWebView(popup: LoginPopup, config: PlatformLoginSpec) {
        val web = popup.webView
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(web, true)
        val settings = web.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.loadsImagesAutomatically = true
        settings.javaScriptCanOpenWindowsAutomatically = true
        settings.setSupportMultipleWindows(true)
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        settings.setSupportZoom(false)
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.userAgentString = webView?.settings?.userAgentString ?: settings.userAgentString
        webView?.let { main ->
            settings.useWideViewPort = main.settings.useWideViewPort
            settings.loadWithOverviewMode = main.settings.loadWithOverviewMode
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.safeBrowsingEnabled = true
        }
        web.overScrollMode = View.OVER_SCROLL_NEVER
        installPageMessageBridge(web, config)
        installPlatformDocumentStart(web, config)
        web.webChromeClient =
            object : WebChromeClient() {
                /** 在授权弹窗内继续创建新的可见覆盖层以保留 opener 链 */
                override fun onCreateWindow(
                    view: WebView?,
                    isDialog: Boolean,
                    isUserGesture: Boolean,
                    resultMsg: Message?,
                ): Boolean = createPopupWindow(resultMsg)

                /** 页面调用 window.close 后撤下弹窗并优先复核原生凭据 */
                override fun onCloseWindow(window: WebView?) {
                    val popup = window?.let { findPopup(it) } ?: return
                    dismissPopup(popup)
                }

                /** 仅在没有拦截提示时显示授权页加载进度 */
                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                    if (completed || popup.notice != null) return
                    val progress = newProgress.coerceIn(0, 100)
                    popup.statusView.text =
                        if (progress >= 100) {
                            "请在上方官方页面完成登录"
                        } else {
                            "正在加载授权页面 $progress%"
                        }
                }
            }
        web.webViewClient =
            object : WebViewClient() {
                /** 授权弹窗内只放行官方 HTTPS 或内部占位地址，其余显示可见拦截提示 */
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val current = findPopup(view ?: return true) ?: return true
                    return !allowPopupNavigation(current, request?.url?.toString().orEmpty())
                }

                /** 兼容旧 WebView 的弹窗导航校验 */
                @Suppress("DEPRECATION")
                override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                    val current = findPopup(view ?: return true) ?: return true
                    return !allowPopupNavigation(current, url.orEmpty())
                }

                /** 导航开始时核对官方地址、刷新可见状态并补装旧 WebView 转发器 */
                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    val current = view?.let { findPopup(it) } ?: return
                    val target = url.orEmpty()
                    if (target.isEmpty() || PlatformLoginWebPolicy.isInternalUrl(target)) return
                    val currentConfig = spec ?: return
                    if (!PlatformLoginWebPolicy.isAllowedUrl(currentConfig, target)) {
                        view?.stopLoading()
                        notifyPopupBlocked(current, currentConfig, target)
                        return
                    }
                    current.notice = null
                    current.statusView.text = "正在加载授权页面…"
                    injectRelayIfNeeded(view)
                }

                /** 首帧提交后尽早补齐旧 WebView 的消息转发器 */
                override fun onPageCommitVisible(view: WebView?, url: String?) {
                    super.onPageCommitVisible(view, url)
                    if (!completed) injectRelayIfNeeded(view)
                }

                /** 官方授权页完成后注入带同一 nonce 的状态脚本与适配脚本 */
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    val current = view?.let { findPopup(it) } ?: return
                    val currentConfig = spec ?: return
                    if (completed) return
                    val target = url.orEmpty()
                    injectRelayIfNeeded(view)
                    if (PlatformLoginWebPolicy.isInternalUrl(target)) return
                    if (!PlatformLoginWebPolicy.isAllowedUrl(currentConfig, target)) return
                    if (current.notice == null) current.statusView.text = "请在上方官方页面完成登录"
                    injectPlatformScripts(view, currentConfig, target)
                }

                /** 授权页主帧网络失败时保留窗口并显示可重试提示，不误终止整个登录 */
                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?,
                ) {
                    super.onReceivedError(view, request, error)
                    if (completed || request?.isForMainFrame != true) return
                    val code = error?.errorCode ?: return
                    if (code == WEBVIEW_ERROR_ABORTED) return
                    Log.w(TAG, "${spec?.id ?: "unknown"} popup frame error code=$code")
                    view?.let { findPopup(it) }?.let { popup ->
                        popup.notice = "授权页面加载失败，请返回后重试"
                        popup.statusView.text = popup.notice
                    }
                }

                /** 授权页主帧 HTTP 错误以可见提示反馈，由用户返回主登录页重试 */
                override fun onReceivedHttpError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    errorResponse: WebResourceResponse?,
                ) {
                    super.onReceivedHttpError(view, request, errorResponse)
                    if (completed || request?.isForMainFrame != true) return
                    val statusCode = errorResponse?.statusCode ?: return
                    if (statusCode < 400) return
                    Log.w(TAG, "${spec?.id ?: "unknown"} popup frame http=$statusCode")
                    view?.let { findPopup(it) }?.let { popup ->
                        popup.notice = "授权页面暂时不可用，请返回后重试"
                        popup.statusView.text = popup.notice
                    }
                }

                /** 授权页证书校验失败时只停止并回收该弹窗，绝不绕过 TLS 校验 */
                override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                    handler?.cancel()
                    if (completed) return
                    Log.w(TAG, "${spec?.id ?: "unknown"} popup ssl error primary=${error?.primaryError}")
                    view?.let { findPopup(it) }?.let { popup -> dismissPopup(popup, "授权页安全连接校验失败，请返回后重试") }
                }

                /** 授权弹窗渲染进程退出时只回收当前弹窗并保留主登录会话 */
                override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                    if (!completed) {
                        Log.w(TAG, "${spec?.id ?: "unknown"} popup renderer gone didCrash=${detail?.didCrash()}")
                        view?.let { findPopup(it) }?.let { popup -> dismissPopup(popup, "授权窗口暂时不可用，请重新点击登录") }
                    }
                    return true
                }
            }
    }

    /**
     * 判断授权弹窗导航是否留在官方域，非官方地址仅在当前可见弹窗内提示并阻断
     * @param popup - 发起导航的授权弹窗
     * @param url - 目标地址
     * @returns 是否允许继续加载
     */
    private fun allowPopupNavigation(popup: LoginPopup, url: String): Boolean {
        if (popup !in popups) return false
        if (url.isEmpty() || PlatformLoginWebPolicy.isInternalUrl(url)) return true
        val config = spec ?: return false
        if (PlatformLoginWebPolicy.isAllowedUrl(config, url)) return true
        notifyPopupBlocked(popup, config, url)
        return false
    }

    /**
     * 在授权弹窗顶部和轻提示中显示可见拦截反馈，仅记录协议与主机
     * @param popup - 当前授权弹窗
     * @param config - 当前平台配置
     * @param url - 被拦截地址
     */
    private fun notifyPopupBlocked(popup: LoginPopup, config: PlatformLoginSpec, url: String) {
        if (completed || popup !in popups) return
        val uri = Uri.parse(url)
        val scheme = uri.scheme?.lowercase().orEmpty()
        Log.w(TAG, "Blocked ${config.id} popup navigation scheme=$scheme host=${uri.host.orEmpty()}")
        val message =
            if (scheme.isNotEmpty() && scheme != "https" && scheme != "http") {
                "请使用官方授权页面内的登录方式"
            } else {
                "已拦截非官方链接，请继续使用${config.label}官方登录方式"
            }
        popup.notice = message
        popup.statusView.text = message
        val now = SystemClock.elapsedRealtime()
        if (now - lastBlockedNotice < BLOCKED_NOTICE_INTERVAL_MS) return
        lastBlockedNotice = now
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }

    /**
     * 按 WebView 实例查找仍存活的授权弹窗
     * @param web - WebView 回调传入的实例
     * @returns 对应弹窗或 null
     */
    private fun findPopup(web: WebView): LoginPopup? = popups.firstOrNull { it.webView === web }

    /**
     * 撤下并延时回收授权弹窗，优先原生复核凭据，未成功则允许主页面继续手动重试
     * @param popup - 要关闭的授权弹窗
     * @param failureNotice - 原生失败时保留在顶部状态中的脱敏提示
     */
    private fun dismissPopup(popup: LoginPopup, failureNotice: String? = null) {
        if (!popups.remove(popup)) return
        popup.container.visibility = View.GONE
        (popup.container.parent as? ViewGroup)?.removeView(popup.container)
        popup.webView.stopLoading()
        popup.webView.webViewClient = WebViewClient()
        popup.webView.webChromeClient = WebChromeClient()
        bridges.remove(popup.webView)
        mainHandler.post { destroyPopupNow(popup) }
        if (completed) return
        if (checkCredentialAndFinish()) return
        if (failureNotice != null) {
            blockedReason = null
            updateStatus(failureNotice)
            Toast.makeText(this, failureNotice, Toast.LENGTH_SHORT).show()
        } else {
            blockedReason = REASON_USER_CANCELED
            refreshStatus()
        }
    }

    /**
     * 立即销毁已撤下 WebView 的渲染资源，避免在页面关闭回调栈内销毁自身
     * @param popup - 已从可见列表移除的授权弹窗
     */
    private fun destroyPopupNow(popup: LoginPopup) {
        if (popup.destroyed) return
        popup.destroyed = true
        try {
            popup.webView.stopLoading()
            popup.webView.removeAllViews()
            (popup.webView.parent as? ViewGroup)?.removeView(popup.webView)
            popup.webView.destroy()
        } catch (_: Exception) {
            // 渲染进程可能已回收，无需阻断其余弹窗的清理
        }
    }

    /**
     * 记录被拦截地址的主机并节流显示轻提示，不输出可能含令牌的完整查询串
     * @param config - 平台配置
     * @param url - 被拦截地址
     * @param mainFrame - 是否为主帧导航
     */
    private fun notifyBlocked(config: PlatformLoginSpec, url: String, mainFrame: Boolean) {
        val uri = Uri.parse(url)
        val scheme = uri.scheme?.lowercase().orEmpty()
        val affectsMain = PlatformLoginWebPolicy.isBlockingMainNavigation(config, url, mainFrame)
        Log.w(TAG, "Blocked ${config.id} sub=${!mainFrame} navigation scheme=$scheme host=${uri.host.orEmpty()}")
        if (completed || !affectsMain) return
        blockedReason = REASON_NAVIGATION_BLOCKED
        updateStatus(PlatformLoginFlowPolicy.blockedMessage(remainingSeconds()))
        val now = SystemClock.elapsedRealtime()
        if (now - lastBlockedNotice < BLOCKED_NOTICE_INTERVAL_MS) return
        lastBlockedNotice = now
        val message =
            if (scheme.isNotEmpty() && scheme != "https" && scheme != "http") {
                "请使用网页内的账号登录方式"
            } else {
                "登录页仅允许访问${config.label}官方 HTTPS 页面"
            }
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }

    /**
     * 原生复核当前官方 CookieManager，确认完整凭据后只以成功终态回传 cookie
     * @returns 是否已取得有效凭证并完成登录
     */
    private fun checkCredentialAndFinish(): Boolean {
        if (completed) return false
        val config = spec ?: return false
        try {
            CookieManager.getInstance().flush()
            val cookie = collectOfficialCookie(config)
            if (cookie.isNotEmpty() && PlatformLoginPolicy.hasCredential(config.id, cookie)) {
                finishWithCredential(cookie)
                return true
            }
        } catch (error: Exception) {
            Log.w(TAG, "${config.id} credential read failed: ${error.javaClass.simpleName}")
        }
        return false
    }

    /**
     * 合并平台全部官方 cookie URL 与当前官方页面的可读 cookie，并按名称去重
     * @param config - 平台配置，提供要读取的官方 cookie URL
     * @returns 规范化 cookie 串，仅用于原生校验与成功结果
     */
    private fun collectOfficialCookie(config: PlatformLoginSpec): String {
        val merged = linkedMapOf<String, String>()
        fun append(raw: String?) {
            if (raw.isNullOrBlank()) return
            PlatformLoginPolicy.parseCookies(raw).forEach { (name, value) -> merged[name] = value }
        }
        append(PlatformWebCookies.read(config.id))
        val page = currentPageUrl
        if (!page.isNullOrBlank() && PlatformLoginWebPolicy.isAllowedUrl(config, page)) {
            append(CookieManager.getInstance().getCookie(page))
        }
        return merged.entries.joinToString("; ") { "${it.key}=${it.value}" }
    }

    /**
     * 从当前地址提取仅含协议、主机和端口的来源用于纯策略校验
     * @param url - WebView 当前地址
     * @returns 规范化来源，无法解析时为空串
     */
    private fun originOf(url: String?): String {
        if (url.isNullOrBlank()) return ""
        val uri = Uri.parse(url)
        val scheme = uri.scheme?.lowercase() ?: return ""
        val host = uri.host?.lowercase() ?: return ""
        val port = uri.port
        return if (port == -1 || port == 443) "$scheme://$host" else "$scheme://$host:$port"
    }

    /**
     * 只回传通过平台凭据校验的 cookie，并以共享成功状态结束 Activity
     * @param cookie - 已确认有效的平台会话 cookie
     */
    private fun finishWithCredential(cookie: String) {
        if (completed || cookie.isBlank()) return
        finishWithResult(STATUS_SUCCESS, REASON_COMPLETED, cookie = cookie)
    }

    /**
     * 统一回传所有终态，旧插件可继续读取成功时的 cookie，新插件读取共享状态与原因
     *
     * 使用 RESULT_OK 保留旧版本对取消结果的区分能力；成功凭据只写入已校验的 cookie extra
     * @param status - 共享登录状态
     * @param reason - 共享原因码
     * @param cookie - 仅成功时写入的已校验 cookie 串
     * @param message - 可选的脱敏展示文案
     */
    private fun finishWithResult(
        status: String,
        reason: String,
        cookie: String? = null,
        message: String? = null,
    ) {
        if (completed) return
        completed = true
        pageReturning = false
        awaitingThemeReady = false
        mainHandler.removeCallbacks(cookiePoller)
        mainHandler.removeCallbacks(loginTimeout)
        mainHandler.removeCallbacks(countdownTicker)
        val result =
            Intent()
                .putExtra(EXTRA_RESULT_STATUS, status)
                .putExtra(EXTRA_RESULT_REASON, reason)
                .putExtra(
                    EXTRA_RESULT_MESSAGE,
                    message ?: PlatformLoginFlowPolicy.terminalMessage(status, reason),
                )
        if (status == STATUS_SUCCESS && !cookie.isNullOrEmpty()) {
            result.putExtra(EXTRA_RESULT_COOKIE, cookie)
        }
        setResult(RESULT_OK, result)
        Log.i(TAG, "${spec?.id ?: "unknown"} finished status=$status reason=$reason")
        finish()
    }

    /** 顶部取消按钮主动结束登录并回传用户取消原因 */
    private fun cancelByUser() {
        finishWithResult(STATUS_CANCELED, REASON_USER_CANCELED)
    }

    /** 返回键优先关闭最上层授权弹窗，其次回退主页面历史，无历史时按用户取消回传 */
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (!completed && popups.isNotEmpty()) {
            dismissPopup(popups.last())
            return
        }
        val web = webView
        if (!completed && web != null && web.canGoBack()) {
            web.goBack()
            return
        }
        if (!completed) {
            cancelByUser()
            return
        }
        finish()
    }

    /** 对未完成即被系统关闭的页面回传取消，并移除轮询、计时器、可见授权窗口和主 WebView */
    override fun onDestroy() {
        if (!completed && !isChangingConfigurations) {
            finishWithResult(STATUS_CANCELED, REASON_USER_CANCELED)
        }
        completed = true
        awaitingThemeReady = false
        themeCover = null
        mainHandler.removeCallbacks(cookiePoller)
        mainHandler.removeCallbacks(loginTimeout)
        mainHandler.removeCallbacks(countdownTicker)
        val pendingPopups = popups.toList()
        popups.clear()
        bridges.clear()
        pendingPopups.forEach { popup -> destroyPopupNow(popup) }
        webView?.let { web ->
            try {
                web.stopLoading()
                (web.parent as? ViewGroup)?.removeView(web)
                web.removeAllViews()
                web.destroy()
            } catch (_: Exception) {
                // 渲染进程已退出时只需释放剩余引用
            }
        }
        webView = null
        loginPageHost = null
        statusView = null
        progressBar = null
        super.onDestroy()
    }
}
