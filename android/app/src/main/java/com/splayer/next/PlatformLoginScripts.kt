package com.splayer.next

/**
 * 网易云桌面登录页在手机屏幕上的官方弹窗适配与统一品牌主题脚本
 *
 * 只调整外层背景、品牌头部与官方表单样式，不修改提交、账号或 cookie 逻辑
 */
object PlatformLoginScripts {
    private val NONCE_REGEX = Regex("[a-f0-9]{32}")
    private const val NONCE_PLACEHOLDER = "__SPLAYER_PAGE_NONCE__"

    /**
     * 校验原生生成的页面会话随机数
     * @param nonce - 128 位小写十六进制随机数
     */
    private fun requireValidNonce(nonce: String) {
        require(NONCE_REGEX.matches(nonce)) { "nonce must be 32 lowercase hex characters" }
    }

    /**
     * 将校验后的会话随机数写入脚本闭包常量
     * @param script - 含随机数占位符的页面脚本
     * @param nonce - 已校验的页面会话随机数
     * @returns 绑定随机数的页面脚本
     */
    private fun bindNonce(script: String, nonce: String): String = script.replace(NONCE_PLACEHOLDER, nonce)

    /**
     * 网易云无需额外页面适配
     * @param platform - 平台标识
     * @param nonce - 原生生成的页面会话随机数
     * @returns 空串
     */
    fun forPlatform(platform: String, nonce: String): String {
        requireValidNonce(nonce)
        return ""
    }

    /**
     * 网易云无需注入第三方登录 iframe 脚本
     * @param platform - 平台标识
     * @param nonce - 原生生成的页面会话随机数
     * @returns 空串
     */
    fun documentStartScript(platform: String, nonce: String): String {
        requireValidNonce(nonce)
        return ""
    }

    /**
     * 网易云无需运行第三方登录切换脚本的来源
     * @param platform - 平台标识
     * @returns 空集合
     */
    fun documentStartOrigins(platform: String): Set<String> = emptySet()

    /**
     * 生成网易云顶层页面的统一登录状态通知脚本
     *
     * 只上报页面阶段与固定原因码，不读取或输出 cookie 值；重复注入保持幂等
     * @param platform - 平台标识
     * @param nonce - 原生生成的页面会话随机数
     * @returns 页面状态脚本，非网易云为空串
     */
    fun statusScript(platform: String, nonce: String): String {
        requireValidNonce(nonce)
        if (platform != "netease") return ""
        return bindNonce(
            """
        (function () {
          if (window.top !== window) return;
          var PLATFORM = "$platform";
          var TYPE = "splayer-platform-login";
          var NONCE = "$NONCE_PLACEHOLDER";
          var stringify = JSON.stringify;
          var sendNative = null;
          function connectNative() {
            var bridge = window.splayerPlatformLogin;
            if (!bridge || typeof bridge.postMessage !== "function") return;
            try {
              sendNative = bridge.postMessage.bind(bridge);
            } catch (error) {}
          }
          connectNative();
          function cookieMap() {
            var map = {};
            var items = document.cookie ? document.cookie.split(";") : [];
            for (var i = 0; i < items.length; i++) {
              var pair = items[i].replace(/^\s+/, "");
              var eq = pair.indexOf("=");
              if (eq <= 0) continue;
              var name = pair.substring(0, eq).trim();
              var value = pair.substring(eq + 1).trim();
              if (value.charAt(0) === '"') value = value.substring(1);
              if (value.length > 0 && value.charAt(value.length - 1) === '"') value = value.substring(0, value.length - 1);
              if (name && value) map[name] = value;
            }
            return map;
          }
          function hasCredential() {
            var c = cookieMap();
            return !!c.MUSIC_U;
          }
          function sendToBridge(message) {
            if (!sendNative) return;
            try {
              sendNative(stringify(message));
            } catch (error) {}
          }
          function notify(phase, reason) {
            if (phase === "ready") {
              if (window.__splayerPlatformLoginReadySent) return;
              window.__splayerPlatformLoginReadySent = true;
            } else {
              if (window.__splayerPlatformLoginLast === "returning:completed" && phase !== "returning") return;
              var key = phase + ":" + (reason || "");
              if (window.__splayerPlatformLoginLast === key) return;
              window.__splayerPlatformLoginLast = key;
            }
            var message = { type: TYPE, phase: phase };
            if (reason) message.reason = reason;
            message.nonce = NONCE;
            sendToBridge(message);
          }
          window.__splayerPlatformLoginHasCredential = hasCredential;
          var autoReady = PLATFORM === "netease";
          if (autoReady) notify("ready");
          if (window.__splayerPlatformLoginWatching) return;
          window.__splayerPlatformLoginWatching = true;
          function checkReturn() {
            if (hasCredential()) notify("returning", "completed");
          }
          checkReturn();
          setInterval(checkReturn, 600);
          window.addEventListener("load", function () {
            if (autoReady) notify("ready");
          });
        })();
            """.trimIndent(),
            nonce,
        )
    }
}
