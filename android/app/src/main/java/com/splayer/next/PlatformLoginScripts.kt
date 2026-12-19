package com.splayer.next

/**
 * 桌面登录页在手机屏幕上的官方弹窗适配与统一品牌主题脚本
 *
 * 只调整外层背景、品牌头部与官方表单样式，不修改提交、账号或 cookie 逻辑
 */
object PlatformLoginScripts {
    /** 支持统一页面状态通知的平台标识 */
    private val STATUS_PLATFORMS = setOf("netease", "qqmusic", "kugou", "kuwo", "migu")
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
     * 按平台取已实测的适配或统一主题脚本
     * @param platform - 平台标识
     * @param nonce - 原生生成的页面会话随机数
     * @returns 页面脚本，无需适配或换肤的平台为空串
     */
    fun forPlatform(platform: String, nonce: String): String {
        requireValidNonce(nonce)
        return when (platform) {
            "qqmusic" -> "${statusScript(platform, nonce)}\n${bindNonce(QQ_THEME, nonce)}"
            "kugou" -> "${statusScript(platform, nonce)}\n${bindNonce(KUGOU, nonce)}"
            "migu" -> "${statusScript(platform, nonce)}\n${bindNonce(MIGU, nonce)}"
            "kuwo" -> "${statusScript(platform, nonce)}\n${bindNonce(KUWO, nonce)}"
            else -> ""
        }
    }

    /**
     * 取只注入官方第三方登录 iframe 的切换或主题脚本
     * @param platform - 平台标识
     * @param nonce - 原生生成的页面会话随机数
     * @returns 在文档创建时执行的脚本，无需定制的平台为空串
     */
    fun documentStartScript(platform: String, nonce: String): String {
        requireValidNonce(nonce)
        return when (platform) {
            "qqmusic" -> "${statusScript(platform, nonce)}\n${bindNonce(QQ_THEME, nonce)}\n$QQ_GRAPH_THEME"
            "kugou" ->
                "${statusScript(platform, nonce)}\n${bindNonce(KUGOU, nonce)}\n" +
                    "$KUGOU_FRAME_THEME\n${bindNonce(KUGOU_RETURN_FRAME, nonce)}"
            "migu" -> "${statusScript(platform, nonce)}\n${bindNonce(MIGU, nonce)}\n$MIGU_PASSPORT_THEME"
            "kuwo" -> "${statusScript(platform, nonce)}\n${bindNonce(KUWO, nonce)}"
            else -> ""
        }
    }

    /**
     * 取允许运行第三方登录切换或主题脚本的精确来源
     * @param platform - 平台标识
     * @returns 官方授权 iframe 的 HTTPS 来源集合
     */
    fun documentStartOrigins(platform: String): Set<String> = when (platform) {
        "qqmusic" -> setOf("https://y.qq.com", "https://graph.qq.com")
        "kugou" -> setOf(
            "https://www.kugou.com",
            "https://m.kugou.com",
            "https://login-user.kugou.com",
            "https://staticssl.kugou.com",
        )
        "migu" -> setOf("https://music.migu.cn", "https://passport.migu.cn")
        "kuwo" -> setOf("https://www.kuwo.cn", "https://m.kuwo.cn", "https://passport.kuwo.cn", "https://login.kuwo.cn")
        else -> emptySet()
    }

    /**
     * 生成顶层页面的统一登录状态通知脚本
     *
     * 只上报页面阶段与固定原因码，不读取或输出 cookie 值；重复注入保持幂等
     * @param platform - 平台标识
     * @param nonce - 原生生成的页面会话随机数
     * @returns 页面状态脚本，不支持的平台为空串
     */
    fun statusScript(platform: String, nonce: String): String {
        requireValidNonce(nonce)
        if (platform !in STATUS_PLATFORMS) return ""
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
          function positive(value) {
            if (typeof value !== "string" || value.length === 0) return false;
            var nonzero = false;
            for (var i = 0; i < value.length; i++) {
              var code = value.charCodeAt(i);
              if (code < 48 || code > 57) return false;
              if (code !== 48) nonzero = true;
            }
            return nonzero;
          }
          function hasCredential() {
            var c = cookieMap();
            if (PLATFORM === "qqmusic") {
              var uin = String(c.uin || c.p_uin || c.wxuin || c.luin || "").replace(/^o/, "");
              return positive(uin) && !!(c.qm_keyst || c.qqmusic_key || c.qqmusic_key_hq || c.p_skey || c.skey || c.pskey);
            }
            if (PLATFORM === "kugou") {
              return !!(c.token || c.t || c.KuGouToken || c.kugou_token) && positive(c.userid || c.userId || c.uid || "");
            }
            if (PLATFORM === "kuwo") return positive(c.userid || "") && !!(c.sid || c.websid);
            if (PLATFORM === "netease") return !!c.MUSIC_U;
            if (PLATFORM === "migu") return !!c.pacmtoken;
            return false;
          }
          function isReturnPage() {
            try {
              var host = location.hostname.toLowerCase();
              var path = location.pathname;
              if (PLATFORM === "kugou" && host === "staticssl.kugou.com" && path === "/common/html/login/regok.html") return true;
              if (PLATFORM === "qqmusic" && host === "y.qq.com" && path === "/portal/wx_redirect.html") return true;
            } catch (error) {}
            return false;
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
            if (hasCredential() || isReturnPage()) notify("returning", "completed");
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

    private val KUGOU_RETURN_FRAME = """
        (function () {
          if (window.top === window) return;
          try {
            if (location.hostname.toLowerCase() !== "staticssl.kugou.com") return;
            if (location.pathname !== "/common/html/login/regok.html") return;
          } catch (error) {
            return;
          }
          var NONCE = "$NONCE_PLACEHOLDER";
          var stringify = JSON.stringify;
          var message = { type: "splayer-platform-login", phase: "returning", reason: "completed", nonce: NONCE };
          try {
            var bridge = window.splayerPlatformLogin;
            if (bridge && typeof bridge.postMessage === "function") {
              bridge.postMessage.bind(bridge)(stringify(message));
            }
          } catch (error) {}
        })();
    """.trimIndent()

    private val QQ_THEME = """
        (function () {
          if (window.top !== window) return;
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
          var KEY = "__splayerOfficialLogin";
          var state = window[KEY];
          if (!state || state.platform !== "qqmusic") {
            state = window[KEY] = {
              platform: "qqmusic", dialog: null, triggered: false, timer: null,
              frameReady: false, hidden: [], listening: false
            };
          }
          if (state.timer) clearInterval(state.timer);
          if (typeof state.missingSince !== "number") state.missingSince = 0;
          if (typeof state.openingSince !== "number") state.openingSince = 0;
          if (!state.closedReported) state.closedReported = false;
          if (!state.blockedReported) state.blockedReported = false;
          if (typeof state.startedAt !== "number") state.startedAt = Date.now();
          function notifyStatus(phase, reason) {
            if (phase === "ready") {
              if (window.__splayerPlatformLoginReadySent) return;
              window.__splayerPlatformLoginReadySent = true;
            } else {
              if (window.__splayerPlatformLoginLast === "returning:completed" && phase !== "returning") return;
              var key = phase + ":" + (reason || "");
              if (window.__splayerPlatformLoginLast === key) return;
              window.__splayerPlatformLoginLast = key;
            }
            if (!sendNative) return;
            var message = { type: "splayer-platform-login", phase: phase };
            if (reason) message.reason = reason;
            message.nonce = NONCE;
            try {
              sendNative(stringify(message));
            } catch (error) {}
          }
          function hasVisibleCredential() {
            try {
              return typeof window.__splayerPlatformLoginHasCredential === "function" && window.__splayerPlatformLoginHasCredential();
            } catch (error) {
              return false;
            }
          }
          function reportNavigationBlocked() {
            state.blockedReported = true;
            notifyStatus("ready");
            if (hasVisibleCredential()) notifyStatus("returning", "completed");
            else notifyStatus("blocked", "navigation-blocked");
          }
          var STYLE_ID = "splayer-official-login-style";
          var styleObserver = null;
          function stopStyleObserver() {
            if (!styleObserver) return;
            styleObserver.disconnect();
            styleObserver = null;
          }
          function ensureStyle() {
            if (document.getElementById(STYLE_ID)) {
              stopStyleObserver();
              return true;
            }
            var root = document.head || document.documentElement;
            if (!root) return false;
            var style = document.createElement("style");
            style.id = STYLE_ID;
            style.textContent = [
              "html{zoom:1!important;-webkit-text-size-adjust:100%!important;text-size-adjust:100%!important}",
              "html,html body{margin:0!important;padding:0!important;width:100vw!important;height:100vh!important;max-width:100vw!important;max-height:100vh!important;overflow:hidden!important;overflow:clip!important;overscroll-behavior:none!important;overscroll-behavior-x:none!important;overscroll-behavior-y:none!important;background:#F5F6F8!important}",
              "html{position:fixed!important;inset:0!important;touch-action:none!important}",
              "html body{position:fixed!important;inset:0!important;touch-action:none!important}",
              '[data-splayer-login-hidden="1"]{display:none!important}',
              ".yqq-dialog-root{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:100vw!important;max-height:100vh!important;overflow:hidden!important;overscroll-behavior:none!important;touch-action:none!important;isolation:isolate!important;background:#F5F6F8!important;z-index:2147483600!important}",
              ".yqq-dialog-mask{display:none!important}",
              ".yqq-dialog-wrap{position:static!important;width:100%!important;height:100%!important;padding:0!important;margin:0!important;overflow:visible!important}",
              ".yqq-dialog{position:static!important;left:0!important;top:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;transform:none!important;transform-origin:top left!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;background:#F5F6F8!important;box-shadow:none!important}",
              ".yqq-dialog-content{position:static!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;border-radius:0!important;overflow:visible!important;background:transparent!important;padding:0!important}",
              ".yqq-dialog-body{position:static!important;width:100%!important;height:100%!important;padding:0!important;margin:0!important;overflow:visible!important}",
              ".login-box{display:block!important;width:100%!important;height:100%!important;background:transparent!important;padding:0!important;margin:0!important}",
              ".login-box-hd,.login-box-download,.login-box-bd__item:not(.current),.yqq-dialog-content>div[aria-hidden]{display:none!important}",
              ".login-box-bd{width:100%!important;height:100%!important;padding:0!important;margin:0!important;overflow:visible!important}",
              ".login-box-bd__item.current,.login-box-bd__qq{display:block!important;width:100%!important;height:100%!important;padding:0!important;margin:0!important;overflow:visible!important}",
              ".login-box-bd__qq iframe{display:block!important;position:fixed!important;left:0!important;top:0!important;width:100vw!important;height:100vh!important;max-width:100vw!important;max-height:100vh!important;border:0!important;background:#F5F6F8!important;overscroll-behavior:none!important}"
            ].join("");
            root.appendChild(style);
            stopStyleObserver();
            return true;
          }
          function watchStyleRoot() {
            if (styleObserver || document.getElementById(STYLE_ID)) return;
            styleObserver = new MutationObserver(function () {
              ensureStyle();
            });
            styleObserver.observe(document, { childList: true });
          }
          function restoreIsolation() {
            for (var i = 0; i < state.hidden.length; i++) {
              state.hidden[i].removeAttribute("data-splayer-login-hidden");
            }
            state.hidden = [];
          }
          function isolate(root) {
            var node = root;
            while (node.parentElement && node !== document.body) {
              var parent = node.parentElement;
              for (var child = parent.firstElementChild; child; child = child.nextElementSibling) {
                if (child === node || child.hasAttribute("data-splayer-login-hidden")) continue;
                child.setAttribute("data-splayer-login-hidden", "1");
                state.hidden.push(child);
              }
              node = parent;
            }
          }
          function isLoginFrame(source) {
            var root = document.querySelector(".yqq-dialog-root");
            if (!root || !source) return false;
            var frames = root.querySelectorAll("iframe");
            for (var i = 0; i < frames.length; i++) {
              if (frames[i].contentWindow === source) return true;
            }
            return false;
          }
          function revealIfReady() {
            if (!state.frameReady || !state.dialog || !ensureStyle()) return;
            window.__splayerOfficialLoginReady = "qqmusic";
            notifyStatus("ready");
          }
          function handleMessage(event) {
            var data = event.data;
            if (!data || data.source !== "splayer-login-theme" || data.platform !== "qqmusic") return;
            if (!isLoginFrame(event.source)) return;
            state.frameReady = true;
            tick();
          }
          if (!state.listening) {
            state.listening = true;
            window.addEventListener("message", handleMessage);
          }
          function applyDialog(dialog) {
            if (!dialog) return;
            dialog.style.setProperty("position", "static", "important");
            dialog.style.setProperty("left", "0", "important");
            dialog.style.setProperty("top", "0", "important");
            dialog.style.setProperty("width", "100vw", "important");
            dialog.style.setProperty("height", "100vh", "important");
            dialog.style.setProperty("max-width", "none", "important");
            dialog.style.setProperty("max-height", "none", "important");
            dialog.style.setProperty("margin", "0", "important");
            dialog.style.setProperty("border", "0", "important");
            dialog.style.setProperty("border-radius", "0", "important");
            dialog.style.setProperty("transform", "none", "important");
            dialog.style.setProperty("transform-origin", "top left", "important");
            dialog.style.setProperty("background", "#F5F6F8", "important");
            dialog.style.setProperty("box-shadow", "none", "important");
          }
          function tick() {
            if (!ensureStyle()) watchStyleRoot();
            if (document.documentElement) {
              document.documentElement.classList.add("splayer-official-login-isolated");
            }
            var root = document.querySelector(".yqq-dialog-root");
            if (root) {
              state.missingSince = 0;
              state.openingSince = 0;
              if (state.dialog !== root) {
                if (state.dialog) restoreIsolation();
                state.dialog = root;
                state.frameReady = false;
                isolate(root);
              }
              applyDialog(root.querySelector(".yqq-dialog") || root);
              revealIfReady();
              return;
            }
            if (state.dialog) {
              if (!state.missingSince) state.missingSince = Date.now();
              if (Date.now() - state.missingSince < 1500) return;
              restoreIsolation();
              state.dialog = null;
              state.frameReady = false;
              try {
                delete window.__splayerOfficialLoginReady;
              } catch (error) {
                window.__splayerOfficialLoginReady = undefined;
              }
              notifyStatus("ready");
              if (!state.closedReported) {
                state.closedReported = true;
                if (hasVisibleCredential()) notifyStatus("returning", "completed");
                else notifyStatus("blocked", "user-canceled");
              }
              return;
            }
            state.missingSince = 0;
            if (state.closedReported || state.blockedReported) return;
            var now = Date.now();
            var trigger = document.querySelector(".top_login__link");
            if (!trigger) {
              if (now - state.startedAt >= 8000) reportNavigationBlocked();
              return;
            }
            if (state.triggered && now - state.triggered < 1200) return;
            if (!state.openingSince) state.openingSince = now;
            if (now - state.openingSince >= 8000) {
              reportNavigationBlocked();
              return;
            }
            state.triggered = now;
            trigger.click();
          }
          state.timer = setInterval(tick, 200);
          tick();
          if (!ensureStyle()) watchStyleRoot();
        })();
    """.trimIndent()

    private val KUGOU = """
        (function () {
          if (window.top !== window) return;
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
          var KEY = "__splayerOfficialLogin";
          var state = window[KEY];
          if (!state || state.platform !== "kugou") {
            if (window[KEY] && window[KEY].timer) clearInterval(window[KEY].timer);
            state = window[KEY] = {
              platform: "kugou", dialog: null, hidden: [], triggered: false, timer: null,
              frameReady: false, listening: false
            };
          }
          if (state.timer) clearInterval(state.timer);
          if (typeof state.missingSince !== "number") state.missingSince = 0;
          if (typeof state.openingSince !== "number") state.openingSince = 0;
          if (!state.closedReported) state.closedReported = false;
          if (!state.blockedReported) state.blockedReported = false;
          if (typeof state.startedAt !== "number") state.startedAt = Date.now();
          function notifyStatus(phase, reason) {
            if (phase === "ready") {
              if (window.__splayerPlatformLoginReadySent) return;
              window.__splayerPlatformLoginReadySent = true;
            } else {
              if (window.__splayerPlatformLoginLast === "returning:completed" && phase !== "returning") return;
              var key = phase + ":" + (reason || "");
              if (window.__splayerPlatformLoginLast === key) return;
              window.__splayerPlatformLoginLast = key;
            }
            if (!sendNative) return;
            var message = { type: "splayer-platform-login", phase: phase };
            if (reason) message.reason = reason;
            message.nonce = NONCE;
            try {
              sendNative(stringify(message));
            } catch (error) {}
          }
          function hasVisibleCredential() {
            try {
              return typeof window.__splayerPlatformLoginHasCredential === "function" && window.__splayerPlatformLoginHasCredential();
            } catch (error) {
              return false;
            }
          }
          function reportNavigationBlocked() {
            state.blockedReported = true;
            notifyStatus("ready");
            if (hasVisibleCredential()) notifyStatus("returning", "completed");
            else notifyStatus("blocked", "navigation-blocked");
          }
          var STYLE_ID = "splayer-official-login-style";
          var styleObserver = null;
          function stopStyleObserver() {
            if (!styleObserver) return;
            styleObserver.disconnect();
            styleObserver = null;
          }
          function ensureStyle() {
            if (document.getElementById(STYLE_ID)) {
              stopStyleObserver();
              return true;
            }
            var root = document.head || document.documentElement;
            if (!root) return false;
            var style = document.createElement("style");
            style.id = STYLE_ID;
            style.textContent = [
              "html{zoom:1!important;-webkit-text-size-adjust:100%!important;text-size-adjust:100%!important}",
              "html.splayer-official-login-isolated{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:100vw!important;max-height:100vh!important;margin:0!important;padding:0!important;overflow:hidden!important;overflow:clip!important;overscroll-behavior:none!important;overscroll-behavior-x:none!important;overscroll-behavior-y:none!important;touch-action:none!important;background:#F5F6F8!important}",
              "html.splayer-official-login-isolated body{width:100vw!important;height:100vh!important;max-width:100vw!important;max-height:100vh!important;margin:0!important;padding:0!important;position:fixed!important;inset:0!important;overflow:hidden!important;overflow:clip!important;overscroll-behavior:none!important;overscroll-behavior-x:none!important;overscroll-behavior-y:none!important;touch-action:none!important;background:#F5F6F8!important}",
              '[data-splayer-login-hidden="1"]{display:none!important}',
              "html.splayer-official-login-isolated #KgPopupLoginBox{position:fixed!important;left:0!important;top:0!important;right:auto!important;bottom:auto!important;width:100vw!important;height:100vh!important;max-width:100vw!important;max-height:100vh!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;box-shadow:none!important;background:#F5F6F8!important;transform:none!important;transform-origin:top left!important;overflow:hidden!important;overflow:clip!important;overscroll-behavior:none!important;touch-action:none!important;isolation:isolate!important;box-sizing:border-box!important;z-index:2147483600!important;display:block!important}",
              "html.splayer-official-login-isolated #KgPopupLoginBox #loginIframe{display:block!important;position:static!important;width:100%!important;height:100%!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;background:#F5F6F8!important}",
              "html.splayer-official-login-isolated #KgPopupLoginBoxBg{display:none!important}"
            ].join("");
            root.appendChild(style);
            stopStyleObserver();
            return true;
          }
          function watchStyleRoot() {
            if (styleObserver || document.getElementById(STYLE_ID)) return;
            styleObserver = new MutationObserver(function () {
              ensureStyle();
            });
            styleObserver.observe(document, { childList: true });
          }
          function isVisible(element) {
            if (!element || !element.isConnected) return false;
            var style = getComputedStyle(element);
            return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
          }
          function restore() {
            for (var i = 0; i < state.hidden.length; i++) {
              state.hidden[i].removeAttribute("data-splayer-login-hidden");
            }
            state.hidden = [];
            document.documentElement.classList.remove("splayer-official-login-isolated");
            state.dialog = null;
            state.frameReady = false;
          }
          function isolate(root) {
            var node = root;
            while (node.parentElement && node !== document.body) {
              var parent = node.parentElement;
              for (var child = parent.firstElementChild; child; child = child.nextElementSibling) {
                if (child === node || child.hasAttribute("data-splayer-login-hidden")) continue;
                child.setAttribute("data-splayer-login-hidden", "1");
                state.hidden.push(child);
              }
              node = parent;
            }
          }
          function applyFullscreen(root) {
            var props = {
              position: "fixed", left: "0", top: "0", right: "auto", bottom: "auto",
              width: "100vw", height: "100vh", "max-width": "none", "max-height": "none",
              margin: "0", padding: "0", border: "0", "border-radius": "0",
              transform: "none", "transform-origin": "top left", background: "#F5F6F8",
              "box-shadow": "none", overflow: "hidden", "box-sizing": "border-box",
              "z-index": "2147483600", display: "block"
            };
            for (var prop in props) root.style.setProperty(prop, props[prop], "important");
          }
          function isLoginFrame(source) {
            if (!state.dialog || !source) return false;
            var frames = state.dialog.querySelectorAll("iframe");
            for (var i = 0; i < frames.length; i++) {
              if (frames[i].contentWindow === source) return true;
            }
            return false;
          }
          function revealIfReady() {
            if (!state.frameReady || !state.dialog || !ensureStyle()) return;
            window.__splayerOfficialLoginReady = "kugou";
            notifyStatus("ready");
          }
          function handleMessage(event) {
            var data = event.data;
            if (!data || data.source !== "splayer-login-theme" || data.platform !== "kugou") return;
            if (!isLoginFrame(event.source)) return;
            state.frameReady = true;
            tick();
          }
          if (!state.listening) {
            state.listening = true;
            window.addEventListener("message", handleMessage);
          }
          function openOfficialLogin() {
            if (state.dialog || state.closedReported || state.blockedReported) return;
            var now = Date.now();
            var trigger = document.querySelector(".cmhead1_d5._login");
            if (!trigger) {
              if (now - state.startedAt >= 8000) reportNavigationBlocked();
              return;
            }
            if (state.triggered && now - state.triggered < 1200) return;
            if (!state.openingSince) state.openingSince = now;
            if (now - state.openingSince >= 8000) {
              reportNavigationBlocked();
              return;
            }
            state.triggered = now;
            trigger.click();
          }
          function tick() {
            if (!ensureStyle()) watchStyleRoot();
            var root = document.querySelector("#KgPopupLoginBox");
            if (!isVisible(root)) {
              if (state.dialog) {
                if (!state.missingSince) state.missingSince = Date.now();
                if (Date.now() - state.missingSince < 1500) return;
                restore();
                try {
                  delete window.__splayerOfficialLoginReady;
                } catch (error) {
                  window.__splayerOfficialLoginReady = undefined;
                }
                notifyStatus("ready");
                if (!state.closedReported) {
                  state.closedReported = true;
                  if (hasVisibleCredential()) notifyStatus("returning", "completed");
                  else notifyStatus("blocked", "user-canceled");
                }
                return;
              }
              state.missingSince = 0;
              try {
                delete window.__splayerOfficialLoginReady;
              } catch (error) {
                window.__splayerOfficialLoginReady = undefined;
              }
              openOfficialLogin();
              return;
            }
            state.missingSince = 0;
            state.openingSince = 0;
            if (state.dialog !== root) {
              if (state.dialog) restore();
              state.dialog = root;
              state.frameReady = false;
              document.documentElement.classList.add("splayer-official-login-isolated");
              isolate(root);
            }
            applyFullscreen(root);
            revealIfReady();
          }
          state.timer = setInterval(tick, 200);
          tick();
          if (!ensureStyle()) watchStyleRoot();
        })();
    """.trimIndent()

    private val QQ_GRAPH_THEME = """
        (function () {
          if (window.top === window) return;
          if (window.__splayerUnifiedTheme === "qqmusic") return;
          window.__splayerUnifiedTheme = "qqmusic";
          var STYLE_ID = "splayer-login-theme";
          var added = false;
          var notified = false;
          var timer = null;
          var observer = null;
          function announceReady() {
            if (notified) return;
            notified = true;
            requestAnimationFrame(function () {
              requestAnimationFrame(function () {
                try {
                  if (window.parent !== window) {
                    window.parent.postMessage({ source: "splayer-login-theme", platform: "qqmusic" }, "*");
                  }
                } catch (error) {}
              });
            });
          }
          function ensureStyle() {
            var root = document.head || document.documentElement;
            if (!root) return false;
            if (!document.getElementById(STYLE_ID)) {
              var style = document.createElement("style");
              style.id = STYLE_ID;
              style.textContent = [
                "html{zoom:1!important;-webkit-text-size-adjust:100%!important;text-size-adjust:100%!important}",
                "html,body{margin:0!important;padding:0!important;width:100vw!important;height:100vh!important;max-width:100vw!important;max-height:100vh!important;background:#F5F6F8!important;overflow:hidden!important;overflow:clip!important;overscroll-behavior:none!important;overscroll-behavior-x:none!important;overscroll-behavior-y:none!important;touch-action:none!important}",
                "html{position:fixed!important;inset:0!important}",
                "body{position:fixed!important;inset:0!important}",
                "#app,.login-page,.login-card,.login-card__view{width:100%!important;height:100%!important;background:transparent!important;position:static!important;padding:0!important;margin:0!important;max-width:none!important;min-height:0!important}",
                ".password-login-panel__title,.login-input__prefix{display:none!important}",
                ".password-login-panel{position:static!important;width:100%!important;max-width:none!important;padding:0!important;margin:0!important;background:transparent!important}",
                ".password-login-panel__fields{position:absolute!important;top:211px!important;left:40px!important;right:40px!important;width:auto!important;margin:0!important;padding:0!important}",
                ".password-login-panel__account,.password-login-panel__password{width:100%!important;margin:0!important;padding:0!important}",
                ".login-input{box-sizing:border-box!important;height:60px!important;width:100%!important;border-radius:10px!important;background:#FFFFFF!important;padding:0 20px!important;display:flex!important;align-items:center!important;margin:0 0 15px!important;box-shadow:none!important;border:none!important}",
                ".login-input__field{box-sizing:border-box!important;flex:1!important;width:auto!important;min-width:0!important;height:100%!important;min-height:0!important;font-size:17px!important;color:#111214!important;background:transparent!important;border:0!important;outline:none!important;padding:0!important;line-height:normal!important}",
                ".login-input__field::placeholder{color:#B4B7BD!important;font-size:17px!important;opacity:1!important}",
                ".login-input__suffix{flex:none!important;display:flex!important;align-items:center!important;height:26px!important;padding-left:12px!important;margin-left:10px!important;border-left:1px solid #E2E4E7!important}",
                ".password-login-panel__find-pwd{color:#31C27C!important;font-size:14px!important;line-height:26px!important;padding:0!important;background:transparent!important;border:0!important;white-space:nowrap!important}",
                ".password-login-panel__actions{position:static!important;width:auto!important;padding:0!important;margin:0!important}",
                ".password-login-panel__submit{box-sizing:border-box!important;position:absolute!important;left:40px!important;top:362px!important;width:calc(100vw - 80px)!important;height:49px!important;line-height:normal!important;border-radius:25px!important;background:#31C27C!important;color:#FFFFFF!important;font-size:17px!important;font-weight:600!important;border:none!important;padding:0!important;display:flex!important;align-items:center!important;justify-content:center!important;box-shadow:none!important;opacity:1!important}",
                ".password-login-panel__submit.q-button_primary,.password-login-panel__submit:disabled{background:#31C27C!important;color:#FFFFFF!important;opacity:1!important}",
                ".password-login-panel__submit .q-button__inner,.password-login-panel__submit span{color:inherit!important;font-size:17px!important;font-weight:600!important;opacity:1!important}",
                ".password-login-panel__agreement{position:absolute!important;left:0!important;right:0!important;top:430px!important;width:auto!important;margin:0!important;padding:0!important;display:flex!important;align-items:center!important;justify-content:center!important;height:20px!important;font-size:12px!important;line-height:18px!important}",
                ".password-login-panel__agreement .q-checkbox{width:14px!important;height:14px!important;margin-right:8px!important;flex:none!important}",
                ".password-login-panel__agreement .q-checkbox__icon{width:14px!important;height:14px!important;border-radius:50%!important;border:1px solid #9AA0A8!important;background:transparent!important}",
                ".password-login-panel__agreement .q-checkbox__input{width:14px!important;height:14px!important;opacity:0!important}",
                ".password-login-panel__agreement-text{font-size:12px!important;line-height:18px!important;color:#8B9099!important;white-space:nowrap!important}",
                ".password-login-panel__agreement-prefix{font-size:12px!important;color:#8B9099!important;margin:0!important}",
                ".password-login-panel__link{font-size:12px!important;color:#31C27C!important;padding:0!important;margin:0!important;background:transparent!important;border:0!important;line-height:18px!important;height:18px!important}",
                "#splayer-login-header{position:fixed!important;top:70px!important;left:0!important;right:0!important;z-index:4!important;text-align:center!important;pointer-events:none!important}",
                "#splayer-login-header .sl-logo{width:53px!important;height:53px!important;margin:0 auto!important;border-radius:11px!important;display:flex!important;align-items:center!important;justify-content:center!important;background:#31C27C!important;color:#FFFFFF!important;font-weight:700!important;font-size:30px!important;line-height:1!important;font-family:sans-serif!important}",
                "#splayer-login-header .sl-title{margin-top:20px!important;color:#111214!important;font-size:17px!important;line-height:24px!important;font-weight:500!important}",
                "#splayer-login-footer{position:fixed!important;left:0!important;right:0!important;bottom:18px!important;text-align:center!important;color:#999CA1!important;font-size:12px!important;line-height:17px!important;z-index:4!important;pointer-events:none!important}"
              ].join("");
              root.appendChild(style);
            }
            if (added) return true;
            if (!document.body) return false;
            added = true;
            var prefix = document.querySelector(".password-login-panel__agreement-prefix");
            if (prefix && prefix.textContent === "已阅读并同意") prefix.textContent = "我已阅读并同意";
            var header = document.createElement("div");
            header.id = "splayer-login-header";
            var logo = document.createElement("div");
            logo.className = "sl-logo";
            logo.textContent = "Q";
            var title = document.createElement("div");
            title.className = "sl-title";
            title.textContent = "登录「QQ 音乐」账号";
            header.appendChild(logo);
            header.appendChild(title);
            document.body.appendChild(header);
            var footer = document.createElement("div");
            footer.id = "splayer-login-footer";
            footer.textContent = "登录完成后会自动返回";
            document.body.appendChild(footer);
            return true;
          }
          function stop() {
            if (timer) clearInterval(timer);
            if (observer) observer.disconnect();
            timer = null;
            observer = null;
          }
          function hasReadyLoginView() {
            var views = document.querySelectorAll(".scan-login-panel,.password-login-panel");
            for (var i = 0; i < views.length; i++) {
              var style = getComputedStyle(views[i]);
              var rect = views[i].getBoundingClientRect();
              if (style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0) return true;
            }
            return false;
          }
          function tick() {
            if (!ensureStyle()) return;
            if (document.readyState !== "complete" || !hasReadyLoginView()) return;
            stop();
            announceReady();
          }
          observer = new MutationObserver(tick);
          observer.observe(document, { childList: true, subtree: true });
          timer = setInterval(tick, 80);
          tick();
        })();
    """.trimIndent()

    private val KUGOU_FRAME_THEME = """
        (function () {
          if (window.top === window) return;
          if (window.__splayerKugouTheme) return;
          window.__splayerKugouTheme = true;
          var STYLE_ID = "splayer-login-theme";
          var timer = null;
          var observer = null;
          var notified = false;
          function announceReady() {
            if (notified) return;
            notified = true;
            requestAnimationFrame(function () {
              requestAnimationFrame(function () {
                try {
                  if (window.parent !== window) {
                    window.parent.postMessage({ source: "splayer-login-theme", platform: "kugou" }, "*");
                  }
                } catch (error) {}
              });
            });
          }
          function ensureStyle() {
            var root = document.head || document.documentElement;
            if (!root) return false;
            if (!document.getElementById(STYLE_ID)) {
              var style = document.createElement("style");
              style.id = STYLE_ID;
              style.textContent = [
                "html{zoom:1!important;-webkit-text-size-adjust:100%!important;text-size-adjust:100%!important}",
                "html,body{margin:0!important;padding:0!important;width:100vw!important;max-width:100vw!important;height:100vh!important;min-height:100vh!important;overflow:hidden!important;overflow:clip!important;overscroll-behavior:none!important;overscroll-behavior-x:none!important;overscroll-behavior-y:none!important;touch-action:none!important;background:#F5F6F8!important}",
                "html,body{position:fixed!important;inset:0!important}",
                "body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif!important}",
                "#KgPopupLoginBox.kg_popup_login{position:static!important;left:auto!important;top:auto!important;width:100%!important;height:auto!important;min-height:100vh!important;max-width:none!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;background:#F5F6F8!important;box-shadow:none!important;overflow:visible!important;z-index:auto!important;transform:none!important}",
                "#KgPopupLoginBoxBg,.kg_popup_close,.kg_popup_switch,#j_kg_popup_qrcode_ct,#j_kg_popup_switch_tip{display:none!important}",
                "#j_kg_popup_ct.kg_popup_ct{width:100%!important;height:auto!important;min-height:100vh!important;margin:0!important;padding:211px 40px 90px!important;box-sizing:border-box!important;background:transparent!important;overflow:visible!important}",
                "#j_kg_popup_ct .kg_popup_hd{display:none!important}",
                ".kg_popup_bd{width:100%!important;height:auto!important;margin:0!important;padding:0!important;background:transparent!important}",
                "#KgPopupLoginForm{display:block;width:100%!important;height:auto!important;margin:0!important;padding:0!important}",
                "#KgPopupLoginForm .kg_popup_txt_area{width:100%!important;height:auto!important;min-height:0!important;margin:0 0 15px!important;padding:0!important;background:transparent!important}",
                "#KgPopupLoginForm .kg_popup_txt_box{display:flex!important;align-items:center!important;width:100%!important;height:60px!important;line-height:normal!important;margin:0!important;padding:0 10px 0 20px!important;background:#FFFFFF!important;border:0!important;border-radius:10px!important;box-sizing:border-box!important;box-shadow:0 2px 8px rgba(49,194,124,0.04)!important}",
                "#KgPopupLoginForm .kg_popup_txt_tl{display:none!important}",
                "#KgPopupLoginForm .kg_popup_txt_ipt{display:block!important;float:none!important;flex:1 1 auto!important;width:100%!important;min-width:0!important;height:60px!important;line-height:normal!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;outline:none!important;background:transparent!important;color:#111214!important;font-size:17px!important;font-family:inherit!important;box-shadow:none!important;-webkit-appearance:none!important;appearance:none!important}",
                "#KgPopupLoginForm .kg_popup_txt_ipt::-webkit-outer-spin-button,#KgPopupLoginForm .kg_popup_txt_ipt::-webkit-inner-spin-button{-webkit-appearance:none!important;margin:0!important}",
                "#KgPopupLoginForm .kg_popup_txt_ipt::placeholder{color:#B4B7BD!important;font-size:17px!important;opacity:1!important}",
                "#KgPopupLoginForm #KgPopupCode{flex:1 1 0!important;width:0!important}",
                "#KgPopupLoginForm #KgPopupSendCode{display:inline-block!important;flex:none!important;float:none!important;position:static!important;height:30px!important;margin:0 0 0 8px!important;padding:0 10px!important;border:1px solid #A7E3C5!important;border-radius:15px!important;background:#EAF8F1!important;color:#168B5B!important;font-size:13px!important;font-weight:500!important;line-height:28px!important;white-space:nowrap!important;text-decoration:none!important;box-sizing:border-box!important;cursor:pointer!important}",
                "#KgPopupLoginForm #KgPopupSendCode.disabled,#KgPopupLoginForm #KgPopupSendCode.tempDisabled{background:#ECF0EE!important;color:#99A39E!important}",
                "#KgPopupLoginNoticeArea{height:auto!important;min-height:0!important;margin:-4px 0 10px!important;padding:0 4px!important;font-size:12px!important;line-height:18px!important;box-sizing:border-box!important}",
                "#KgPopupLoginForm #kg_popup_login_btn_box,#KgPopupLoginForm #kg_popup_login_btn_box>div{width:100%!important;height:auto!important;margin:0!important;padding:0!important}",
                "#KgPopupLoginForm #KgPopupLoginBtn{display:block!important;width:100%!important;height:49px!important;line-height:49px!important;margin:1px 0 0!important;padding:0!important;border:0!important;border-radius:25px!important;background:#31C27C!important;color:#FFFFFF!important;font-size:17px!important;font-weight:600!important;text-align:center!important;box-shadow:0 7px 16px rgba(49,194,124,0.2)!important;opacity:1!important;-webkit-appearance:none!important;appearance:none!important}",
                "#splayer-login-header{position:fixed!important;top:70px!important;left:0!important;right:0!important;z-index:10!important;text-align:center!important;pointer-events:none!important}",
                "#splayer-login-header .sl-logo{width:53px!important;height:53px!important;margin:0 auto!important;border-radius:11px!important;display:flex!important;align-items:center!important;justify-content:center!important;background:#31C27C!important;color:#FFFFFF!important;font-weight:700!important;font-size:30px!important;line-height:1!important;font-family:sans-serif!important}",
                "#splayer-login-header .sl-title{margin-top:20px!important;color:#111214!important;font-size:17px!important;line-height:24px!important;font-weight:500!important}",
                "#splayer-login-footer{position:fixed!important;left:0!important;right:0!important;bottom:18px!important;z-index:10!important;text-align:center!important;color:#999CA1!important;font-size:12px!important;line-height:17px!important;pointer-events:none!important}"
              ].join("");
              root.appendChild(style);
            }
            return true;
          }
          function ensureChrome() {
            if (!document.body || document.getElementById("splayer-login-header")) return;
            var header = document.createElement("div");
            header.id = "splayer-login-header";
            var logo = document.createElement("div");
            logo.className = "sl-logo";
            logo.textContent = "K";
            var title = document.createElement("div");
            title.className = "sl-title";
            title.textContent = "登录「酷狗音乐」账号";
            header.appendChild(logo);
            header.appendChild(title);
            document.body.appendChild(header);
            var footer = document.createElement("div");
            footer.id = "splayer-login-footer";
            footer.textContent = "登录完成后会自动返回";
            document.body.appendChild(footer);
          }
          function stop() {
            if (timer) clearInterval(timer);
            if (observer) observer.disconnect();
            timer = null;
            observer = null;
          }
          function tick() {
            ensureStyle();
            ensureChrome();
            var form = document.querySelector("#j_kg_popup_ct");
            if (document.readyState === "complete" && form && getComputedStyle(form).display !== "none") {
              stop();
              announceReady();
              return;
            }
            var trigger = document.querySelector("#j_kg_popup_switch") || document.querySelector(".kg_popup_switch");
            if (trigger) trigger.click();
          }
          observer = new MutationObserver(tick);
          observer.observe(document, { childList: true, subtree: true });
          timer = setInterval(tick, 80);
          tick();
        })();
    """.trimIndent()

    private val MIGU = """
        (function () {
          if (window.top !== window || window.__splayerMiguTheme) return;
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
          window.__splayerMiguTheme = true;
          var STYLE_ID = "splayer-official-login-style";
          var triggered = false;
          var timer = null;
          var styleObserver = null;
          var frameReady = false;
          var listening = false;
          function notifyStatus(phase) {
            if (phase === "ready") {
              if (window.__splayerPlatformLoginReadySent) return;
              window.__splayerPlatformLoginReadySent = true;
            }
            if (!sendNative) return;
            var message = { type: "splayer-platform-login", phase: phase, nonce: NONCE };
            try {
              sendNative(stringify(message));
            } catch (error) {}
          }
          function stopStyleObserver() {
            if (!styleObserver) return;
            styleObserver.disconnect();
            styleObserver = null;
          }
          function watchStyleRoot() {
            if (styleObserver || document.getElementById(STYLE_ID)) return;
            styleObserver = new MutationObserver(function () {
              ensureStyle();
            });
            styleObserver.observe(document, { childList: true });
          }
          function ensureStyle() {
            if (document.getElementById(STYLE_ID)) {
              stopStyleObserver();
              return true;
            }
            var root = document.head || document.documentElement;
            if (!root) return false;
            var style = document.createElement("style");
            style.id = STYLE_ID;
            style.textContent = [
              "html{zoom:1!important;-webkit-text-size-adjust:100%!important;text-size-adjust:100%!important}",
              "html.splayer-migu-login-open,html.splayer-migu-login-open body{width:100vw!important;height:100vh!important;max-width:100vw!important;max-height:100vh!important;margin:0!important;padding:0!important;overflow:hidden!important;overflow:clip!important;overscroll-behavior:none!important;overscroll-behavior-x:none!important;overscroll-behavior-y:none!important;touch-action:none!important;background:#FFF4F8!important}",
              "html.splayer-migu-login-open,html.splayer-migu-login-open body{position:fixed!important;inset:0!important}",
              "html.splayer-migu-login-open .login-container{position:fixed!important;left:0!important;top:0!important;right:0!important;bottom:0!important;width:100vw!important;height:100vh!important;padding:0!important;margin:0!important;background:#FFF4F8!important;overflow:hidden!important;overflow:clip!important;overscroll-behavior:none!important;touch-action:none!important;isolation:isolate!important;box-sizing:border-box!important;z-index:2147483500!important}",
              "html.splayer-migu-login-open .login-container .close-login{display:none!important}",
              "html.splayer-migu-login-open #login-content{position:absolute!important;left:0!important;top:0!important;width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;transform:none!important;background:transparent!important;overflow:hidden!important;overflow:clip!important;overscroll-behavior:none!important;touch-action:none!important}",
              "html.splayer-migu-login-open .migu-auth-dialog{position:fixed!important;left:0!important;top:0!important;right:0!important;bottom:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;background:transparent!important;overflow:hidden!important;transform:none!important;z-index:2147483550!important}",
              "html.splayer-migu-login-open .migu-auth-dialog__wrap{position:static!important;top:auto!important;left:auto!important;width:100%!important;height:100%!important;margin:0!important;padding:0!important;border-radius:0!important;background:#FFF4F8!important;transform:none!important;overflow:hidden!important}",
              "html.splayer-migu-login-open .migu-auth-dialog__close{display:none!important}",
              "html.splayer-migu-login-open .migu-auth-dialog__iframe{position:fixed!important;left:0!important;top:0!important;display:block!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;background:#FFF4F8!important;transform:none!important;transform-origin:top left!important;overflow:hidden!important;overscroll-behavior:none!important;touch-action:none!important;z-index:2147483560!important}",
              "#splayer-login-header{position:fixed!important;top:70px!important;left:0!important;right:0!important;z-index:2147483600!important;text-align:center!important;pointer-events:none!important}",
              "#splayer-login-header .sl-logo{width:53px!important;height:53px!important;margin:0 auto!important;border-radius:11px!important;display:flex!important;align-items:center!important;justify-content:center!important;background:#EB2F82!important;color:#FFFFFF!important;font-weight:700!important;font-size:30px!important;line-height:1!important;font-family:sans-serif!important}",
              "#splayer-login-header .sl-title{margin-top:20px!important;color:#111214!important;font-size:17px!important;line-height:24px!important;font-weight:500!important}",
              "#splayer-login-footer{position:fixed!important;left:0!important;right:0!important;bottom:18px!important;z-index:2147483600!important;text-align:center!important;color:#999CA1!important;font-size:12px!important;line-height:17px!important;pointer-events:none!important}"
            ].join("");
            root.appendChild(style);
            stopStyleObserver();
            return true;
          }
          function isVisible(element) {
            if (!element || !element.isConnected) return false;
            var style = getComputedStyle(element);
            if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
            var rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && element.getClientRects().length > 0;
          }
          function setImportant(element, prop, value) {
            if (element) element.style.setProperty(prop, value, "important");
          }
          function ensureChrome() {
            if (!document.body || document.getElementById("splayer-login-header")) return;
            var header = document.createElement("div");
            header.id = "splayer-login-header";
            var logo = document.createElement("div");
            logo.className = "sl-logo";
            logo.textContent = "M";
            var title = document.createElement("div");
            title.className = "sl-title";
            title.textContent = "登录「咪咕音乐」账号";
            header.appendChild(logo);
            header.appendChild(title);
            document.body.appendChild(header);
            var footer = document.createElement("div");
            footer.id = "splayer-login-footer";
            footer.textContent = "登录完成后会自动返回";
            document.body.appendChild(footer);
          }
          function openLogin() {
            if (triggered) return;
            var trigger = document.querySelector(".login");
            if (!isVisible(trigger)) return;
            triggered = true;
            trigger.click();
          }
          function isLoginFrame(source) {
            if (!source) return false;
            var frames = document.querySelectorAll(".migu-auth-dialog__iframe");
            for (var i = 0; i < frames.length; i++) {
              if (frames[i].contentWindow === source) return true;
            }
            return false;
          }
          function revealIfReady(frame) {
            if (!frameReady || !isVisible(frame)) return;
            window.__splayerOfficialLoginReady = "migu";
            notifyStatus("ready");
          }
          function handleMessage(event) {
            var data = event.data;
            if (!data || data.source !== "splayer-login-theme" || data.platform !== "migu") return;
            if (!isLoginFrame(event.source)) return;
            frameReady = true;
            tick();
          }
          if (!listening) {
            listening = true;
            window.addEventListener("message", handleMessage);
          }
          function tick() {
            if (!ensureStyle()) watchStyleRoot();
            var container = document.querySelector(".login-container");
            var frame = document.querySelector(".migu-auth-dialog__iframe");
            if (!isVisible(frame)) {
              frameReady = false;
              try {
                delete window.__splayerOfficialLoginReady;
              } catch (error) {
                window.__splayerOfficialLoginReady = undefined;
              }
              openLogin();
              return;
            }
            triggered = true;
            document.documentElement.classList.add("splayer-migu-login-open");
            ensureChrome();
            setImportant(container, "position", "fixed");
            setImportant(container, "left", "0");
            setImportant(container, "top", "0");
            setImportant(container, "width", "100vw");
            setImportant(container, "height", "100vh");
            setImportant(container, "background", "#FFF4F8");
            var content = container && container.querySelector("#login-content");
            setImportant(content, "position", "absolute");
            setImportant(content, "left", "0");
            setImportant(content, "top", "0");
            setImportant(content, "width", "100%");
            setImportant(content, "height", "100%");
            setImportant(content, "max-width", "none");
            setImportant(content, "transform", "none");
            var dialogs = document.querySelectorAll(".migu-auth-dialog");
            for (var i = 0; i < dialogs.length; i++) {
              var dialog = dialogs[i];
              setImportant(dialog, "position", "fixed");
              setImportant(dialog, "left", "0");
              setImportant(dialog, "top", "0");
              setImportant(dialog, "right", "0");
              setImportant(dialog, "bottom", "0");
              setImportant(dialog, "width", "100vw");
              setImportant(dialog, "height", "100vh");
              setImportant(dialog, "max-width", "none");
              setImportant(dialog, "max-height", "none");
              setImportant(dialog, "background", "transparent");
              setImportant(dialog, "transform", "none");
              var wrap = dialog.querySelector(".migu-auth-dialog__wrap");
              setImportant(wrap, "position", "static");
              setImportant(wrap, "width", "100%");
              setImportant(wrap, "height", "100%");
              setImportant(wrap, "top", "auto");
              setImportant(wrap, "background", "#FFF4F8");
              var close = dialog.querySelector(".migu-auth-dialog__close");
              setImportant(close, "display", "none");
              var item = dialog.querySelector(".migu-auth-dialog__iframe");
              setImportant(item, "position", "fixed");
              setImportant(item, "left", "0");
              setImportant(item, "top", "0");
              setImportant(item, "display", "block");
              setImportant(item, "width", "100vw");
              setImportant(item, "height", "100vh");
              setImportant(item, "max-width", "none");
              setImportant(item, "max-height", "none");
              setImportant(item, "border", "0");
              setImportant(item, "background", "#FFF4F8");
              setImportant(item, "transform", "none");
            }
            var closeTop = document.querySelector(".login-container > .close-login");
            setImportant(closeTop, "display", "none");
            revealIfReady(frame);
          }
          timer = setInterval(tick, 150);
          tick();
          if (!ensureStyle()) watchStyleRoot();
        })();
    """.trimIndent()

    private val MIGU_PASSPORT_THEME = """
        (function () {
          if (window.top === window) return;
          if (window.__splayerMiguPassportTheme) return;
          window.__splayerMiguPassportTheme = true;
          var STYLE_ID = "splayer-login-theme";
          var timer = null;
          var observer = null;
          var notified = false;
          function announceReady() {
            if (notified) return;
            notified = true;
            requestAnimationFrame(function () {
              requestAnimationFrame(function () {
                try {
                  if (window.parent !== window) {
                    window.parent.postMessage({ source: "splayer-login-theme", platform: "migu" }, "*");
                  }
                } catch (error) {}
              });
            });
          }
          function ensureStyle() {
            var root = document.head || document.documentElement;
            if (!root) return false;
            if (!document.getElementById(STYLE_ID)) {
              var style = document.createElement("style");
              style.id = STYLE_ID;
              style.textContent = [
                "html{zoom:1!important;-webkit-text-size-adjust:100%!important;text-size-adjust:100%!important}",
                "html,body{margin:0!important;padding:0!important;width:100vw!important;max-width:100vw!important;height:100vh!important;min-height:100vh!important;overflow:hidden!important;overflow:clip!important;overscroll-behavior:none!important;overscroll-behavior-x:none!important;overscroll-behavior-y:none!important;touch-action:none!important;background:#FFF4F8!important}",
                "html,body{position:fixed!important;inset:0!important}",
                "body{color:#242127!important;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif!important}",
                ".pager{width:100%!important;max-width:none!important;margin:0!important;padding:0!important;box-sizing:border-box!important;background:transparent!important}",
                ".pager>header,.pager .logo{display:none!important}",
                ".con{padding-top:0!important;min-height:0!important;background:transparent!important}",
                "#J_accountLogin,#onekey-con{padding:211px 40px 90px!important;width:100%!important;height:auto!important;min-height:100vh!important;box-sizing:border-box!important;background:transparent!important}",
                "#J_accountLogin .former{display:block!important;width:100%!important;height:auto!important;margin:0!important;padding:0!important;box-sizing:border-box!important;background:transparent!important}",
                "#J_accountLogin .form-item{position:relative!important;width:100%!important;height:60px!important;line-height:normal!important;margin:0 0 15px!important;padding:0 10px 0 20px!important;background:#FFFFFF!important;border:0!important;border-radius:10px!important;box-sizing:border-box!important;box-shadow:0 2px 8px rgba(235,47,130,0.04)!important;overflow:hidden!important}",
                "#J_accountLogin .form-item.focus{border:0!important}",
                "#J_accountLogin .form-item .txt{box-sizing:border-box!important;display:block!important;float:left!important;width:100%!important;height:60px!important;line-height:normal!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;outline:none!important;background:transparent!important;color:#111214!important;font-size:17px!important;font-family:inherit!important;box-shadow:none!important;-webkit-appearance:none!important;appearance:none!important}",
                "#J_accountLogin .form-item .txt.txt2{width:calc(100% - 116px)!important}",
                "#J_accountLogin .form-item input::placeholder{color:#B4B7BD!important;font-size:17px!important;opacity:1!important}",
                "#J_accountLogin .form-item .btn1{display:inline-block!important;float:right!important;width:auto!important;height:30px!important;line-height:28px!important;margin:15px 0 0!important;padding:0 10px!important;border:1px solid #F6A5C4!important;border-radius:15px!important;background:#FFF0F6!important;color:#E51A6D!important;font-size:13px!important;font-weight:500!important;text-align:center!important;white-space:nowrap!important;box-sizing:border-box!important;opacity:1!important;-webkit-appearance:none!important;appearance:none!important}",
                "#J_accountLogin #J_GetSmsCode[disabled],#J_accountLogin #J_GetSmsCode.disabled,#J_accountLogin #J_GetSmsCode.tempDisabled{border-color:#F4DCE6!important;background:#FFF8FB!important;color:#C3A7B2!important}",
                "#J_accountLogin .form-btn{display:block!important;float:none!important;width:100%!important;height:auto!important;margin:1px 0 0!important;padding:0!important;background:transparent!important}",
                "#J_accountLogin .form-btn .submit,#J_accountLogin input.submit{display:block!important;width:100%!important;height:49px!important;line-height:49px!important;margin:0!important;padding:0!important;border:0!important;border-radius:25px!important;background:#EB2F82!important;color:#FFFFFF!important;font-size:17px!important;font-weight:600!important;text-align:center!important;box-shadow:0 7px 16px rgba(235,47,130,0.2)!important;-webkit-appearance:none!important;appearance:none!important}",
                "#J_accountLogin .submit:disabled,#J_accountLogin .submit.disabled{opacity:0.55!important;box-shadow:none!important}",
                "#J_accountLogin .link-wrap.accountP{display:block!important;float:none!important;width:100%!important;height:auto!important;margin:8px 0 0!important;padding:10px 0!important;overflow:visible!important;text-align:center!important;box-sizing:border-box!important}",
                "#J_accountLogin .link-wrap.accountP a{display:inline-block!important;float:none!important;color:#EB2F82!important;font-size:14px!important;font-weight:500!important;line-height:22px!important;text-decoration:none!important;background:transparent!important}",
                "#J_accountLogin .protocol-privacy.add-label{display:flex!important;align-items:flex-start!important;justify-content:flex-start!important;width:100%!important;height:auto!important;margin:13px 0 0!important;padding:0!important;gap:6px!important;background:transparent!important;color:#93868C!important;font-size:12px!important;line-height:18px!important;text-align:left!important;box-sizing:border-box!important}",
                "#J_accountLogin .protocol-privacy input[type=checkbox]{accent-color:#EB2F82!important}",
                "#J_accountLogin .protocol-privacy .checkbox-label{flex:none!important;color:#93868C!important;font-size:12px!important;line-height:18px!important;white-space:nowrap!important}",
                "#J_accountLogin .protocol-privacy span,#J_accountLogin .protocol-privacy a{font-size:12px!important;line-height:18px!important;color:#93868C!important}",
                "#J_accountLogin .protocol-privacy a,#J_accountLogin .protocol-privacy .privacies a{color:#EB2F82!important;text-decoration:none!important}",
                "#splayer-login-header{position:fixed!important;top:70px!important;left:0!important;right:0!important;z-index:10!important;text-align:center!important;pointer-events:none!important}",
                "#splayer-login-header .sl-logo{width:53px!important;height:53px!important;margin:0 auto!important;border-radius:11px!important;display:flex!important;align-items:center!important;justify-content:center!important;background:#EB2F82!important;color:#FFFFFF!important;font-weight:700!important;font-size:30px!important;line-height:1!important;font-family:sans-serif!important}",
                "#splayer-login-header .sl-title{margin-top:20px!important;color:#111214!important;font-size:17px!important;line-height:24px!important;font-weight:500!important}",
                "#splayer-login-footer{position:fixed!important;left:0!important;right:0!important;bottom:18px!important;z-index:10!important;text-align:center!important;color:#999CA1!important;font-size:12px!important;line-height:17px!important;pointer-events:none!important}"
              ].join("");
              root.appendChild(style);
            }
            return true;
          }
          function ensureChrome() {
            if (!document.body || document.getElementById("splayer-login-header")) return;
            var header = document.createElement("div");
            header.id = "splayer-login-header";
            var logo = document.createElement("div");
            logo.className = "sl-logo";
            logo.textContent = "M";
            var title = document.createElement("div");
            title.className = "sl-title";
            title.textContent = "登录「咪咕音乐」账号";
            header.appendChild(logo);
            header.appendChild(title);
            document.body.appendChild(header);
            var footer = document.createElement("div");
            footer.id = "splayer-login-footer";
            footer.textContent = "登录完成后会自动返回";
            document.body.appendChild(footer);
          }
          function stop() {
            if (timer) clearInterval(timer);
            if (observer) observer.disconnect();
            timer = null;
            observer = null;
          }
          function tick() {
            var ready = ensureStyle();
            ensureChrome();
            if (ready && document.readyState === "complete" && document.getElementById("splayer-login-footer")) {
              stop();
              announceReady();
            }
          }
          observer = new MutationObserver(tick);
          observer.observe(document, { childList: true, subtree: true });
          timer = setInterval(tick, 80);
          tick();
        })();
    """.trimIndent()

    private val KUWO = """
(function () {
  if (window.top !== window) return;
  if (window.__splayerKuwoThemeInstalled) return;
  window.__splayerKuwoThemeInstalled = true;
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
  function notifyStatus(phase, reason) {
    if (phase === "ready") {
      if (window.__splayerPlatformLoginReadySent) return;
      window.__splayerPlatformLoginReadySent = true;
    } else {
      if (window.__splayerPlatformLoginLast === "returning:completed" && phase !== "returning") return;
      var key = phase + ":" + (reason || "");
      if (window.__splayerPlatformLoginLast === key) return;
      window.__splayerPlatformLoginLast = key;
    }
    if (!sendNative) return;
    var message = { type: "splayer-platform-login", phase: phase };
    if (reason) message.reason = reason;
    message.nonce = NONCE;
    try {
      sendNative(stringify(message));
    } catch (error) {}
  }
  function hasCredential() {
    try {
      return typeof window.__splayerPlatformLoginHasCredential === "function" && window.__splayerPlatformLoginHasCredential();
    } catch (error) {
      return false;
    }
  }
  var STYLE_ID = "splayer-kuwo-login-style";
  var CSS = [
    "html:has(.reg_login),body:has(.reg_login){overflow:hidden!important;overscroll-behavior:none!important;}",
    ".reg_login{box-sizing:border-box!important;display:flex!important;align-items:center!important;justify-content:center!important;width:var(--splayer-kuwo-viewport-w,100vw)!important;height:var(--splayer-kuwo-viewport-h,100vh)!important;padding:100px 24px 60px!important;overflow-y:auto!important;background:linear-gradient(165deg,#FFFEF2 0%,#FFF9DF 52%,#FFF3C4 100%)!important;font-family:-apple-system,BlinkMacSystemFont,\"Segoe UI\",\"PingFang SC\",sans-serif!important;}",
    ".reg_login .inner{position:relative!important;left:auto!important;top:auto!important;transform:none!important;flex:none!important;box-sizing:border-box!important;width:100%!important;max-width:342px!important;height:auto!important;min-height:390px!important;overflow:visible!important;border-radius:24px!important;background:#FFFFFF!important;color:#2B261B!important;box-shadow:0 14px 36px rgba(111,82,0,.13),0 2px 7px rgba(111,82,0,.06)!important;}",
    ".reg_login .inner .login{height:auto!important;min-height:390px!important;background:transparent!important;}",
    "#splayer-login-header{position:absolute!important;z-index:2!important;top:34px!important;left:0!important;right:auto!important;display:flex!important;align-items:center!important;justify-content:center!important;gap:12px!important;width:100%!important;height:54px!important;color:#2B2416!important;pointer-events:none!important;font-family:-apple-system,BlinkMacSystemFont,\"Segoe UI\",\"PingFang SC\",sans-serif!important;}",
    ".splayer-login-mark{display:flex!important;align-items:center!important;justify-content:center!important;width:48px!important;height:48px!important;border-radius:14px!important;background:linear-gradient(155deg,#FFE94A 0%,#FFD200 72%)!important;color:#35280A!important;font-family:Arial,sans-serif!important;font-size:31px!important;font-weight:900!important;line-height:48px!important;letter-spacing:-2px!important;box-shadow:0 5px 14px rgba(255,199,0,.23)!important;}",
    ".splayer-login-title{font-size:17px!important;font-weight:650!important;line-height:24px!important;letter-spacing:.1px!important;color:#2B2416!important;}",
    "#splayer-login-footer{position:absolute!important;z-index:2!important;left:0!important;right:auto!important;bottom:22px!important;width:100%!important;text-align:center!important;color:#8D8364!important;font-size:12px!important;line-height:18px!important;pointer-events:none!important;font-family:-apple-system,BlinkMacSystemFont,\"Segoe UI\",\"PingFang SC\",sans-serif!important;}",
    ".reg_login .inner .login .platforms{z-index:50!important;box-sizing:border-box!important;display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:center!important;width:100%!important;height:100%!important;padding:24px!important;background:#FFFFFF!important;}",
    ".reg_login .inner .login .platforms .top{display:flex!important;position:absolute!important;z-index:60!important;top:18px!important;right:18px!important;align-items:center!important;justify-content:center!important;width:32px!important;height:32px!important;margin:0!important;padding:0!important;border-radius:50%!important;background:#F5F0DF!important;color:#7D6D49!important;font-size:20px!important;cursor:pointer!important;}",
    ".reg_login .inner .login .platforms .login_item{display:flex!important;flex-wrap:wrap!important;align-items:flex-start!important;justify-content:center!important;gap:8px!important;width:100%!important;margin:0!important;padding:0!important;}",
    ".reg_login .inner .login .platforms .login_item .item{display:flex!important;flex-direction:column!important;align-items:center!important;width:62px!important;margin:0!important;text-align:center!important;cursor:pointer!important;}",
    ".reg_login .inner .login .platforms .login_item .item .icon{display:inline-block!important;width:56px!important;height:56px!important;margin:0 0 8px!important;border:1px solid #FFE06A!important;border-radius:50%!important;background:#FFFBE9!important;box-shadow:0 5px 14px rgba(255,207,0,.14)!important;}",
    ".reg_login .inner .login .platforms .login_item .item .icon:hover{background:#FFF7D1!important;}",
    ".reg_login .inner .login .platforms .login_item .item .text{display:block!important;width:100%!important;height:auto!important;color:#332C1D!important;font-size:12px!important;font-weight:600!important;line-height:20px!important;letter-spacing:.1px!important;}",
    ".reg_login .inner .login .platforms .tip1{margin:19px 0 10px!important;color:#8D8364!important;font-size:13px!important;line-height:22px!important;text-align:center!important;}",
    ".reg_login .inner .login .platforms .tip1 span{color:#9A6A00!important;font-weight:600!important;}",
    ".reg_login .inner .login .platforms .tip1 .noaccess{color:#C7BFA9!important;font-weight:400!important;}",
    ".reg_login .inner .login .platforms .tip2{width:auto!important;max-width:270px!important;margin:0!important;color:#8D8364!important;font-size:12px!important;line-height:21px!important;text-align:center!important;}",
    ".reg_login .inner .login .platforms .tip2 a{color:#8D8364!important;text-decoration:none!important;}",
    ".reg_login .inner .login .platforms .tip2 label{color:#8D8364!important;font-size:12px!important;vertical-align:middle!important;}",
    ".reg_login .inner input[type=\"checkbox\"] + label:before{display:inline-block!important;box-sizing:border-box!important;width:16px!important;height:16px!important;margin:0 6px 0 0!important;border:1px solid #D8CEB3!important;border-radius:5px!important;background:#FFFFFF!important;color:#332C1D!important;font-size:12px!important;font-weight:800!important;line-height:14px!important;text-align:center!important;vertical-align:-3px!important;}",
    ".reg_login .inner input[type=\"checkbox\"]:checked + label:before{border-color:#FFD200!important;background:#FFD200!important;color:#332C1D!important;}",
    ".reg_login .inner .login .account{height:auto!important;min-height:390px!important;background:#FFFFFF!important;}",
    ".reg_login .inner .login .account .tab{display:flex!important;align-items:center!important;justify-content:flex-start!important;box-sizing:border-box!important;height:58px!important;margin:0!important;padding:0 22px!important;border-bottom:1px solid #F1EBDB!important;background:#FFFFFF!important;}",
    ".reg_login .inner .login .account .tab .tab_tag{display:flex!important;align-items:center!important;height:100%!important;}",
    ".reg_login .inner .login .account .tab span{position:relative!important;box-sizing:border-box!important;height:100%!important;margin:0 27px 0 0!important;color:#A29984!important;font-size:16px!important;font-weight:500!important;line-height:57px!important;}",
    ".reg_login .inner .login .account .tab .active{color:#2B261B!important;font-weight:700!important;}",
    ".reg_login .inner .login .account .tab .active:after{left:50%!important;bottom:9px!important;width:24px!important;height:3px!important;transform:translateX(-50%)!important;border-radius:2px!important;background:#FFD200!important;}",
    ".reg_login .inner .login .account .tab > .iconfont{display:inline-flex!important;align-items:center!important;justify-content:center!important;margin-left:auto!important;color:#8D8364!important;font-size:22px!important;line-height:40px!important;cursor:pointer!important;}",
    ".reg_login .inner .login .account .tab_con{box-sizing:border-box!important;padding:22px 22px 0!important;background:#FFFFFF!important;}",
    ".reg_login .inner .login .account .tab_con > .img{display:none!important;}",
    ".reg_login .inner .login .account .tab_con form{width:100%!important;}",
    ".reg_login .inner .login .account .tab_con form .form_item{position:relative!important;margin:0 0 12px!important;}",
    ".reg_login .inner .login .account .tab_con form .form_item input[type=\"text\"],.reg_login .inner .login .account .tab_con form .form_item input[type=\"password\"],.reg_login .inner .login .account .tab_con form .form_item input[type=\"tel\"]{display:block!important;box-sizing:border-box!important;width:100%!important;height:46px!important;margin:0!important;padding:0 12px 0 40px!important;border:1px solid #E8E1D0!important;border-radius:10px!important;background:#FFFEFA!important;color:#2B261B!important;font-family:inherit!important;font-size:14px!important;line-height:44px!important;outline:none!important;box-shadow:none!important;transition:border-color .16s ease,background .16s ease,box-shadow .16s ease!important;}",
    ".reg_login .inner .login .account .tab_con form .form_item input[type=\"text\"]:focus,.reg_login .inner .login .account .tab_con form .form_item input[type=\"password\"]:focus,.reg_login .inner .login .account .tab_con form .form_item input[type=\"tel\"]:focus{border-color:#FFD84A!important;background:#FFFFFF!important;box-shadow:0 0 0 3px rgba(255,216,74,.14)!important;}",
    ".reg_login .inner .login .account .tab_con form .form_item input::placeholder{color:#B2A991!important;opacity:1!important;font-size:14px!important;}",
    ".reg_login .inner .login .account .tab_con form .form_item > .iconfont{position:absolute!important;z-index:1!important;left:14px!important;top:14px!important;margin:0!important;color:#A79B7D!important;font-size:18px!important;line-height:18px!important;pointer-events:none!important;}",
    ".reg_login .inner .login .account .tab_con form .form_item .forget{display:inline-block!important;position:absolute!important;z-index:2!important;right:12px!important;top:13px!important;color:#9A6A00!important;font-size:12px!important;line-height:20px!important;text-decoration:none!important;cursor:pointer!important;}",
    ".reg_login .inner .login .account .tab_con form .form_item.splayer-kuwo-has-code input{padding-right:103px!important;}",
    ".reg_login .inner .login .account .tab_con form .form_item .login_code{position:absolute!important;top:6px!important;right:6px!important;box-sizing:border-box!important;width:84px!important;height:34px!important;border:0!important;border-radius:8px!important;background:#F5F0DF!important;object-fit:cover!important;cursor:pointer!important;}",
    ".reg_login .inner .login .account .tab_con form .form_item .input_code{flex:1 1 auto!important;min-width:0!important;width:auto!important;padding-right:12px!important;}",
    ".reg_login .inner .login .account .tab_con form .form_item .get_code{display:block!important;flex:0 0 106px!important;box-sizing:border-box!important;width:106px!important;height:46px!important;margin:0 0 0 10px!important;border:1px solid #FFE172!important;border-radius:10px!important;background:#FFF6CC!important;color:#7D5A00!important;font-size:13px!important;font-weight:600!important;line-height:44px!important;text-align:center!important;white-space:nowrap!important;}",
    ".reg_login .inner .login .account .tab_con form .form_item .get_code.wait_code{border-color:#ECE5D3!important;background:#F5F2E9!important;color:#A69D89!important;}",
    ".reg_login .inner .login .account .tab_con form .auto_login_out{display:flex!important;align-items:center!important;justify-content:flex-start!important;min-height:20px!important;margin:1px 0 0!important;color:#8D8364!important;font-size:12px!important;line-height:20px!important;}",
    ".reg_login .inner .login .account .tab_con form .auto_login_out label{display:inline-flex!important;align-items:center!important;margin:0!important;color:#8D8364!important;font-size:12px!important;line-height:20px!important;cursor:pointer!important;}",
    ".reg_login .inner .login .account .tab_con form .reg_btn{display:inline-flex!important;align-items:center!important;margin-left:auto!important;color:#9A6A00!important;font-size:12px!important;font-weight:600!important;line-height:20px!important;cursor:pointer!important;}",
    ".reg_login .inner .login .account .tab_con form .text_right{display:inline-flex!important;align-items:center!important;justify-content:flex-end!important;color:#9A6A00!important;font-size:12px!important;line-height:22px!important;cursor:pointer!important;}",
    ".reg_login .inner .login .account .tab_con form .errors{box-sizing:border-box!important;height:21px!important;margin:3px 0 0!important;color:#D5523B!important;font-size:12px!important;line-height:21px!important;text-align:left!important;}",
    ".reg_login .inner .login .account .tab_con form .errors .iconfont{margin-right:4px!important;font-size:14px!important;}",
    ".reg_login .inner .login .account .tab_con form .sub_btn{display:block!important;box-sizing:border-box!important;width:100%!important;height:48px!important;margin:3px 0 0!important;border:0!important;border-radius:12px!important;background:linear-gradient(180deg,#FFE84C 0%,#FFD200 100%)!important;color:#33270A!important;font-family:inherit!important;font-size:16px!important;font-weight:700!important;line-height:48px!important;letter-spacing:1px!important;text-align:center!important;box-shadow:0 6px 15px rgba(255,205,0,.20)!important;cursor:pointer!important;}",
    ".reg_login .inner .login .account .tab_con form .sub_btn:active{background:#FFD95A!important;box-shadow:0 3px 9px rgba(255,205,0,.16)!important;}",
    ".reg_login .inner .login .account .tip_text{display:flex!important;align-items:center!important;justify-content:center!important;margin:14px 22px 8px!important;color:#A29984!important;font-size:12px!important;line-height:18px!important;text-align:center!important;}",
    ".reg_login .inner .login .account .bottom_plat{display:flex!important;align-items:center!important;justify-content:center!important;gap:20px!important;width:100%!important;height:auto!important;margin:0!important;padding:0 0 18px!important;background:#FFFFFF!important;}",
    ".reg_login .inner .login .account .bottom_plat .item1,.reg_login .inner .login .account .bottom_plat .item2,.reg_login .inner .login .account .bottom_plat .item3{display:inline-flex!important;align-items:center!important;justify-content:center!important;width:40px!important;height:40px!important;margin:0!important;border:1px solid #FFE06A!important;border-radius:50%!important;background-color:#FFFBE9!important;cursor:pointer!important;}"
  ].join("\n");
  function syncLayout() {
    var root = document.documentElement;
    if (!root || !root.style || root.clientWidth <= 0 || root.clientHeight <= 0) return;
    root.style.setProperty("--splayer-kuwo-viewport-w", root.clientWidth + "px");
    root.style.setProperty("--splayer-kuwo-viewport-h", root.clientHeight + "px");
  }
  function ensureStyle() {
    syncLayout();
    var current = document.getElementById(STYLE_ID);
    if (current) {
      if (current.textContent !== CSS) current.textContent = CSS;
      return current;
    }
    var parent = document.head || document.documentElement;
    if (!parent) return null;
    var style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    parent.appendChild(style);
    return style;
  }
  var ENTRY_STYLE_ID = "splayer-kuwo-entry-style";
  var ENTRY_CSS = [
    "html:has(.header .reg_text),body:has(.header .reg_text){overflow-x:hidden!important;}",
    ".header .nav_r .reg_text{position:fixed!important;z-index:2147483000!important;top:14px!important;left:calc(var(--splayer-kuwo-viewport-w,100vw) - 108px)!important;right:auto!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;box-sizing:border-box!important;width:94px!important;height:34px!important;margin:0!important;padding:0!important;border:1px solid #FFE06A!important;border-radius:17px!important;background:#FFFBE9!important;color:#5D4A13!important;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif!important;font-size:13px!important;font-weight:600!important;line-height:32px!important;white-space:nowrap!important;cursor:pointer!important;box-shadow:0 4px 12px rgba(111,82,0,.12)!important;}"
  ].join("\n");
  function ensureEntryStyle() {
    var current = document.getElementById(ENTRY_STYLE_ID);
    if (current) {
      if (current.textContent !== ENTRY_CSS) current.textContent = ENTRY_CSS;
      return;
    }
    var parent = document.head || document.documentElement;
    if (!parent) return;
    var style = document.createElement("style");
    style.id = ENTRY_STYLE_ID;
    style.textContent = ENTRY_CSS;
    parent.appendChild(style);
  }
  function ensureChrome(root) {
    if (!root) return;
    var header = document.getElementById("splayer-login-header");
    if (!header) {
      header = document.createElement("div");
      header.id = "splayer-login-header";
      header.innerHTML = "<span class=\"splayer-login-mark\">K</span><span class=\"splayer-login-title\">登录「酷我音乐」账号</span>";
    }
    if (header.parentNode !== root) root.appendChild(header);
    var footer = document.getElementById("splayer-login-footer");
    if (!footer) {
      footer = document.createElement("div");
      footer.id = "splayer-login-footer";
      footer.textContent = "登录完成后会自动返回";
    }
    if (footer.parentNode !== root) root.appendChild(footer);
  }
  function refine(root) {
    root.setAttribute("data-splayer-stage", root.querySelector(".platforms") ? "platforms" : "account");
    var items = root.querySelectorAll(".platforms .login_item .item");
    for (var i = 0; i < items.length; i++) {
      var supported = !!items[i].querySelector(".icon4");
      items[i].classList.toggle("splayer-kuwo-account", supported);
    }
    var codes = root.querySelectorAll(".form_item");
    for (var j = 0; j < codes.length; j++) {
      if (codes[j].querySelector(".login_code")) codes[j].classList.add("splayer-kuwo-has-code");
    }
  }
  function reveal(root) {
    if (!root || !root.querySelector(".inner")) return;
    ensureStyle();
    ensureChrome(root);
    refine(root);
    if (window.__splayerOfficialLoginReady !== "kuwo") {
      window.__splayerOfficialLoginReady = "kuwo";
      notifyStatus("ready");
    }
  }
  var state = { timer: null };
  var startedAt = Date.now();
  function tick() {
    if (hasCredential()) return;
    syncLayout();
    var root = document.querySelector(".reg_login");
    if (root) {
      reveal(root);
      return;
    }
    ensureEntryStyle();
    return;
  }
  state.timer = setInterval(tick, 160);
  tick();
})()

""".trimIndent()

}
