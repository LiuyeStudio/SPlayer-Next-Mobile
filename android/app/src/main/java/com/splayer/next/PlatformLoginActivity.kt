package com.splayer.next

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.SystemClock
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.updatePadding
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/** 在同一个 WebView 中承载平台官方登录页，并在官方回跳后自动回传有效会话 cookie */
class PlatformLoginActivity : Activity() {
    companion object {
        /** 平台标识参数 */
        const val EXTRA_PLATFORM = "platform"

        /** 登录成功后回传的 cookie 串 */
        const val EXTRA_RESULT_COOKIE = "cookie"

        private const val COOKIE_POLL_INTERVAL_MS = 500L

        private const val THEME_READY_POLL_INTERVAL_MS = 32L

        private const val BLOCKED_NOTICE_INTERVAL_MS = 2_000L

        private const val DESKTOP_USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    }

    private var webView: WebView? = null

    private var spec: PlatformLoginSpec? = null

    private var progressBar: ProgressBar? = null

    private var themeCover: View? = null

    private var awaitingThemeReady = false

    private var completed = false

    private var currentPageUrl: String? = null

    private var lastBlockedNotice = -BLOCKED_NOTICE_INTERVAL_MS

    private val mainHandler = Handler(Looper.getMainLooper())

    private val captures = linkedSetOf<WebView>()

    private val cookiePoller = object : Runnable {
        /** 仅在官方成功域检测到完整凭据后结束登录页 */
        override fun run() {
            val config = spec ?: return
            if (completed || isFinishing || isDestroyed) return
            val page = currentPageUrl
            if (page != null && PlatformLoginWebPolicy.isSuccessPage(config, page)) {
                val manager = CookieManager.getInstance()
                manager.flush()
                val cookie = PlatformWebCookies.read(config.id)
                if (PlatformLoginPolicy.hasCredential(config.id, cookie)) {
                    finishWithCredential(cookie)
                    return
                }
            }
            mainHandler.postDelayed(this, COOKIE_POLL_INTERVAL_MS)
        }
    }

    /** 初始化全屏官方页，不再添加自定义标题、说明或完成按钮 */
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val config = PlatformLoginConfig.get(intent.getStringExtra(EXTRA_PLATFORM).orEmpty())
        if (config == null) {
            finish()
            return
        }
        spec = config
        configureWindowAppearance()
        buildContent(config)
        configureWebView(config)
        mainHandler.postDelayed(cookiePoller, COOKIE_POLL_INTERVAL_MS)
    }

    /** 使用浅色系统栏并把输入法与刘海区域让给官方页面 */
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
     * 只构建承载官方页面的 WebView 与细进度条
     * @param config - 当前平台的登录配置，用于让系统栏与页面主题色保持一致
     */
    private fun buildContent(config: PlatformLoginSpec) {
        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()
        val pageColor = when (config.id) {
            "qqmusic", "kugou" -> Color.rgb(245, 246, 248)
            "migu" -> Color.rgb(255, 244, 248)
            else -> Color.WHITE
        }
        val accentColor = when (config.id) {
            "qqmusic", "kugou" -> Color.rgb(49, 194, 124)
            "migu" -> Color.rgb(235, 47, 130)
            else -> Color.rgb(45, 108, 223)
        }
        val root = FrameLayout(this).apply {
            setBackgroundColor(pageColor)
        }
        val needsThemeCover = PlatformLoginWebPolicy.requiresThemeCover(config)
        val web = WebView(this)
        web.setBackgroundColor(pageColor)
        if (needsThemeCover) web.alpha = 0f
        root.addView(
            web,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        webView = web
        if (needsThemeCover) {
            val cover = View(this).apply { setBackgroundColor(pageColor) }
            themeCover = cover
            root.addView(
                cover,
                FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
            )
        }
        progressBar =
            ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
                isIndeterminate = false
                max = 100
                progressTintList = ColorStateList.valueOf(accentColor)
                visibility = ProgressBar.VISIBLE
            }
        root.addView(
            progressBar,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3), Gravity.TOP),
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

    /** 启用官方登录所需的脚本、第三方授权 cookie 与同页多窗口回跳 */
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
        web.webChromeClient =
            object : WebChromeClient() {
                /** 同步顶部细进度条并保持页面白底 */
                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                    progressBar?.progress = newProgress
                    progressBar?.visibility = if (newProgress >= 100) ProgressBar.GONE else ProgressBar.VISIBLE
                }

                /** 截获 window.open 的临时 WebView，随后在同一 Activity 的 WebView 中继续官方地址 */
                override fun onCreateWindow(
                    view: WebView?,
                    isDialog: Boolean,
                    isUserGesture: Boolean,
                    resultMsg: Message?,
                ): Boolean = captureTargetWebView(resultMsg)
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

                /** 页面开始加载时记录主帧地址并选择对应布局视口 */
                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    val config = spec ?: return
                    if (!url.isNullOrEmpty()) {
                        currentPageUrl = url
                        updateViewportFor(config, url)
                    }
                    requestThemeReveal(config)
                }

                /** 返回已实测的官方首页后运行弹窗适配或统一主题，不干预 OAuth、二维码与短信表单页面 */
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    val config = spec ?: return
                    requestThemeReveal(config)
                    if (completed || !PlatformLoginWebPolicy.shouldAdaptPopup(config, url.orEmpty())) return
                    val script = PlatformLoginScripts.forPlatform(config.id)
                    if (script.isNotEmpty()) view?.evaluateJavascript(script, null)
                }
            }
        val documentStartScript = PlatformLoginScripts.documentStartScript(config.id)
        val documentStartOrigins = PlatformLoginScripts.documentStartOrigins(config.id)
        val documentStartSupported = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        Log.i(
            "PlatformLogin",
            "documentStart ${config.id} supported=$documentStartSupported origins=$documentStartOrigins length=${documentStartScript.length}",
        )
        if (
            documentStartScript.isNotEmpty() &&
            documentStartSupported
        ) {
            WebViewCompat.addDocumentStartJavaScript(
                web,
                documentStartScript,
                documentStartOrigins,
            )
        }
        web.loadUrl(config.loginUrl)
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
     * 通过顶层脚本写入的就绪标记撤下首帧遮罩，页面尚未接管时继续等待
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
                web.alpha = 1f
                cover.visibility = View.GONE
                awaitingThemeReady = false
            } else if (!completed && !isFinishing && !isDestroyed) {
                mainHandler.postDelayed({ awaitThemeReady(config) }, THEME_READY_POLL_INTERVAL_MS)
            }
        }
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
        notifyBlocked(config, url, mainFrame)
        return false
    }

    /**
     * 为 window.open 创建不显示的临时 WebView 并交给官方页的脚本
     * @param resultMsg - WebView 要求填充的多窗口结果消息
     * @returns 是否已接管新窗口
     */
    private fun captureTargetWebView(resultMsg: Message?): Boolean {
        if (completed || resultMsg == null) return false
        val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
        val capture = WebView(this)
        capture.settings.javaScriptEnabled = true
        capture.settings.domStorageEnabled = true
        capture.settings.databaseEnabled = true
        capture.settings.javaScriptCanOpenWindowsAutomatically = false
        capture.settings.setSupportMultipleWindows(false)
        capture.settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        capture.settings.userAgentString = webView?.settings?.userAgentString ?: capture.settings.userAgentString
        CookieManager.getInstance().setAcceptThirdPartyCookies(capture, true)
        captures.add(capture)
        capture.webChromeClient =
            object : WebChromeClient() {
                /** 官方授权小窗自行关闭时一并回收且不留下未完成回调 */
                override fun onCloseWindow(window: WebView?) {
                    if (window != null && captures.remove(window)) destroyCapture(window)
                }
            }
        capture.webViewClient =
            object : WebViewClient() {
                /** 截获新窗口首个官方地址并阻止其加载非官方目标 */
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean =
                    handleCapturedUrl(capture, request?.url?.toString())

                /** 兼容旧 WebView 的新窗口跳转回调 */
                @Suppress("DEPRECATION")
                override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean =
                    handleCapturedUrl(capture, url)

                /** 部分授权脚本先写 about:blank，再导航时在这里接续 */
                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    if (handleCapturedUrl(capture, url)) view?.stopLoading()
                }
            }
        transport.webView = capture
        resultMsg.sendToTarget()
        return true
    }

    /**
     * 将授权小窗的真实地址交给主 WebView，并立即停止临时窗口的导航
     * @param capture - 临时窗口
     * @param url - 小窗正在打开的地址
     * @returns 是否已拦截该导航
     */
    private fun handleCapturedUrl(capture: WebView, url: String?): Boolean {
        if (capture !in captures) return true
        val target = url.orEmpty()
        if (PlatformLoginWebPolicy.isInternalUrl(target)) return false
        captures.remove(capture)
        val config = spec
        if (config == null || completed) {
            destroyCapture(capture)
            return true
        }
        if (PlatformLoginWebPolicy.isAllowedUrl(config, target)) {
            mainHandler.post {
                if (!completed && !isFinishing && !isDestroyed) {
                    updateViewportFor(config, target)
                    webView?.loadUrl(target)
                }
                destroyCapture(capture)
            }
        } else {
            destroyCapture(capture)
            notifyBlocked(config, target, true)
        }
        return true
    }

    /**
     * 停止并延时回收临时 WebView，避免在它的回调栈内销毁自身
     * @param capture - 已从 captures 移除的临时窗口
     */
    private fun destroyCapture(capture: WebView) {
        capture.stopLoading()
        capture.webViewClient = WebViewClient()
        capture.webChromeClient = WebChromeClient()
        mainHandler.post {
            capture.removeAllViews()
            capture.destroy()
        }
    }

    /**
     * 记录被拦截地址的主机并节流显示轻提示，不输出可能含令牌的完整查询串
     * @param config - 平台配置
     * @param url - 被拦截地址
     * @param showToast - 是否向用户提示
     */
    private fun notifyBlocked(config: PlatformLoginSpec, url: String, showToast: Boolean) {
        val uri = Uri.parse(url)
        val scheme = uri.scheme?.lowercase().orEmpty()
        Log.w("PlatformLogin", "Blocked ${config.id} navigation scheme=$scheme host=${uri.host.orEmpty()}")
        if (!showToast) return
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
     * 只回传通过平台凭据校验的 cookie，随后关闭 Activity 交还 Capacitor 插件
     * @param cookie - 已确认有效的平台会话 cookie
     */
    private fun finishWithCredential(cookie: String) {
        if (completed) return
        completed = true
        setResult(RESULT_OK, Intent().putExtra(EXTRA_RESULT_COOKIE, cookie))
        finish()
    }

    /** 返回键优先回退官方页历史，无历史时按用户取消回传 */
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        val web = webView
        if (!completed && web != null && web.canGoBack()) {
            web.goBack()
            return
        }
        if (!completed) {
            completed = true
            setResult(RESULT_CANCELED)
        }
        finish()
    }

    /** 移除轮询和临时授权窗口，再释放主 WebView */
    override fun onDestroy() {
        completed = true
        awaitingThemeReady = false
        themeCover = null
        mainHandler.removeCallbacks(cookiePoller)
        val pendingCaptures = captures.toList()
        captures.clear()
        pendingCaptures.forEach { destroyCapture(it) }
        webView?.let { web ->
            web.stopLoading()
            web.removeAllViews()
            web.destroy()
        }
        webView = null
        super.onDestroy()
    }
}
