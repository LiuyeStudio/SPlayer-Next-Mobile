package com.splayer.next

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast

/** 五个在线平台的通用官方网页登录页，只有用户点击完成才回传 cookie */
class PlatformLoginActivity : Activity() {
    companion object {
        /** 平台标识参数 */
        const val EXTRA_PLATFORM = "platform"

        /** 登录成功后回传的 cookie 串 */
        const val EXTRA_RESULT_COOKIE = "cookie"
    }

    private var webView: WebView? = null

    private var spec: PlatformLoginSpec? = null

    private var progressBar: ProgressBar? = null

    private var completed = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val config = PlatformLoginConfig.get(intent.getStringExtra(EXTRA_PLATFORM).orEmpty())
        if (config == null) {
            finish()
            return
        }
        spec = config
        window.statusBarColor = Color.rgb(15, 17, 23)
        buildContent(config)
        configureWebView(config)
    }

    private fun buildContent(config: PlatformLoginSpec) {
        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(15, 17, 23))
            fitsSystemWindows = true
        }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(12), dp(8), dp(12))
        }
        val title = TextView(this).apply {
            text = "${config.label} · 官方登录"
            setTextColor(Color.WHITE)
            textSize = 18f
        }
        header.addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val cancel = Button(this).apply {
            text = "取消"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.TRANSPARENT)
            setOnClickListener { cancelLogin() }
        }
        header.addView(cancel)
        root.addView(header)
        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = false
            max = 100
            visibility = ProgressBar.VISIBLE
        }
        root.addView(progressBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(2)))
        val web = WebView(this)
        root.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        webView = web
        val hint = TextView(this).apply {
            text = "请在官方页面完成登录，返回后点击下方按钮同步账号；不会读取或保存你的密码"
            setTextColor(Color.rgb(180, 188, 200))
            textSize = 12f
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(10), dp(16), dp(4))
        }
        root.addView(hint)
        val complete = Button(this).apply {
            text = "我已完成登录"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.rgb(34, 105, 218))
            setOnClickListener { finishWithCookies() }
        }
        val buttonParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48))
        buttonParams.setMargins(dp(16), dp(4), dp(16), dp(12))
        root.addView(complete, buttonParams)
        setContentView(root)
    }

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
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.javaScriptCanOpenWindowsAutomatically = true
        settings.setSupportMultipleWindows(false)
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.builtInZoomControls = true
        settings.displayZoomControls = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.safeBrowsingEnabled = true
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                progressBar?.progress = newProgress
                progressBar?.visibility = if (newProgress >= 100) ProgressBar.GONE else ProgressBar.VISIBLE
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean =
                shouldBlockNavigation(request?.url)

            @Suppress("DEPRECATION")
            override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean =
                shouldBlockNavigation(url?.let(Uri::parse))
        }
        web.loadUrl(config.loginUrl)
    }

    private fun shouldBlockNavigation(uri: Uri?): Boolean {
        val spec = this.spec ?: return true
        val url = uri?.toString().orEmpty()
        if (url == "about:blank") return false
        if (PlatformLoginConfig.isOfficialUrl(spec, url)) return false
        val scheme = uri?.scheme?.lowercase()
        if (scheme == "mqqapi" || scheme == "mqq" || scheme == "tim" || scheme == "weixin") {
            Toast.makeText(this, "请使用网页内的账号登录方式", Toast.LENGTH_SHORT).show()
        } else if (url.isNotEmpty()) {
            Toast.makeText(this, "登录页仅允许访问${spec.label}官方 HTTPS 页面", Toast.LENGTH_SHORT).show()
        }
        return true
    }

    private fun finishWithCookies() {
        if (completed) return
        val platform = spec?.id ?: return
        CookieManager.getInstance().flush()
        val cookie = PlatformWebCookies.read(platform)
        if (cookie.isBlank()) {
            Toast.makeText(this, "尚未检测到登录 Cookie，请先在官方页面完成登录", Toast.LENGTH_SHORT).show()
            return
        }
        completed = true
        setResult(RESULT_OK, Intent().putExtra(EXTRA_RESULT_COOKIE, cookie))
        finish()
    }

    private fun cancelLogin() {
        completed = true
        setResult(RESULT_CANCELED)
        finish()
    }

    override fun onDestroy() {
        webView?.let { web ->
            web.stopLoading()
            web.removeAllViews()
            web.destroy()
        }
        webView = null
        super.onDestroy()
    }
}
