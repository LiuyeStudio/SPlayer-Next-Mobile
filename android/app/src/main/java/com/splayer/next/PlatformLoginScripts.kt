package com.splayer.next

/**
 * 桌面登录页在手机屏幕上的官方弹窗适配脚本
 *
 * 只隔离弹窗背后的页面，并把原弹窗等比收进可视区域；不修改登录表单，也不添加完成按钮
 */
object PlatformLoginScripts {
    /**
     * 按平台取已实测的适配脚本
     * @param platform - 平台标识
     * @returns 适配脚本，无需适配的平台为空串
     */
    fun forPlatform(platform: String): String = when (platform) {
        "netease" -> NETEASE
        "qqmusic" -> QQ
        "kugou" -> KUGOU
        else -> ""
    }

    /**
     * 取只注入官方第三方登录 iframe 的切换脚本
     * @param platform - 平台标识
     * @returns 在文档创建时执行的脚本，无需切换的平台为空串
     */
    fun documentStartScript(platform: String): String = when (platform) {
        "netease" -> NETEASE
        "qqmusic" -> QQ_ACCOUNT
        "kugou" -> KUGOU_SMS
        else -> ""
    }

    /**
     * 取允许运行第三方登录切换脚本的精确来源
     * @param platform - 平台标识
     * @returns 官方授权 iframe 的 HTTPS 来源集合
     */
    fun documentStartOrigins(platform: String): Set<String> = when (platform) {
        "netease" -> setOf("https://y.music.163.com")
        "qqmusic" -> setOf("https://graph.qq.com")
        "kugou" -> setOf("https://login-user.kugou.com")
        else -> emptySet()
    }

    private val NETEASE = """
        (function () {
          var KEY = "__splayerOfficialLogin";
          var state = window[KEY];
          if (state && state.platform === "netease") return;
          state = window[KEY] = { platform: "netease", triggered: false, adapted: false, saved: [] };
          var STYLE_ID = "splayer-official-login-style";
          function ensureStyle() {
            if (document.getElementById(STYLE_ID)) return;
            var root = document.head || document.documentElement;
            if (!root) return;
            var style = document.createElement("style");
            style.id = STYLE_ID;
            style.textContent = '#page_h5_register_login{max-width:100vw!important;overflow:hidden!important}#page_h5_register_login button{max-width:calc(100vw - 48px)!important}html.splayer-official-login-isolated,html.splayer-official-login-isolated body{overflow:hidden!important;background:#fff!important}';
            root.appendChild(style);
          }
          function isVisible(element) {
            if (!element || !element.isConnected) return false;
            var style = getComputedStyle(element);
            var rect = element.getBoundingClientRect();
            return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0" && rect.width > 0 && rect.height > 0 && element.getClientRects().length > 0;
          }
          function setImportant(element, prop, value) {
            var known = false;
            for (var i = 0; i < state.saved.length; i++) {
              var entry = state.saved[i];
              if (entry.element === element && entry.prop === prop) {
                known = true;
                break;
              }
            }
            if (!known) {
              state.saved.push({
                element: element,
                prop: prop,
                value: element.style.getPropertyValue(prop),
                priority: element.style.getPropertyPriority(prop)
              });
            }
            element.style.setProperty(prop, value, "important");
          }
          function restore() {
            for (var i = 0; i < state.saved.length; i++) {
              var entry = state.saved[i];
              if (entry.value) {
                entry.element.style.setProperty(entry.prop, entry.value, entry.priority);
              } else {
                entry.element.style.removeProperty(entry.prop);
              }
            }
            state.saved = [];
            document.documentElement.classList.remove("splayer-official-login-isolated");
            state.adapted = false;
          }
          function findButton(label) {
            var buttons = document.querySelectorAll("button");
            for (var i = 0; i < buttons.length; i++) {
              if ((buttons[i].textContent || "").replace(/\s+/g, "").indexOf(label) >= 0) return buttons[i];
            }
            return null;
          }
          function adapt(frame) {
            if (!state.adapted) {
              state.adapted = true;
              document.documentElement.classList.add("splayer-official-login-isolated");
            }
            setImportant(frame, "position", "fixed");
            setImportant(frame, "left", "0px");
            setImportant(frame, "top", "0px");
            setImportant(frame, "width", "100vw");
            setImportant(frame, "height", "100vh");
            setImportant(frame, "z-index", "2147483000");
            setImportant(frame, "background", "#fff");
          }
          function tick() {
            ensureStyle();
            var consent = findButton("同意并继续");
            if (isVisible(consent)) {
              if (state.adapted) restore();
              return;
            }
            var frame = document.querySelector('iframe[id^="x-URS-iframe"]');
            if (isVisible(frame)) {
              adapt(frame);
              return;
            }
            if (state.adapted) restore();
            if (state.triggered) return;
            var phone = findButton("手机号登录");
            if (!isVisible(phone)) return;
            state.triggered = true;
            phone.click();
          }
          var observer = new MutationObserver(tick);
          observer.observe(document, { childList: true, subtree: true });
          setInterval(tick, 100);
          tick();
        })();
    """.trimIndent()

    private val QQ = """
        (function () {
          var KEY = "__splayerOfficialLogin";
          var state = window[KEY];
          if (!state || state.platform !== "qqmusic") {
            state = window[KEY] = { platform: "qqmusic", dialog: null, saved: [], hidden: [], triggered: false };
          }
          var STYLE_ID = "splayer-official-login-style";
          function ensureStyle() {
            if (document.getElementById(STYLE_ID)) return;
            var style = document.createElement("style");
            style.id = STYLE_ID;
            style.textContent = '[data-splayer-login-hidden="1"],.login-box-tit__item:not(.current),#_login_frame_wechat_,.login-box-bd__wx-tips,.login-box-download{display:none!important}html.splayer-official-login-isolated,html.splayer-official-login-isolated body{overflow:hidden!important;background:#fff!important}';
            (document.head || document.documentElement).appendChild(style);
          }
          function isVisible(element) {
            if (!element || !element.isConnected) return false;
            var style = getComputedStyle(element);
            return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
          }
          function setImportant(element, prop, value) {
            var known = false;
            for (var i = 0; i < state.saved.length; i++) {
              var entry = state.saved[i];
              if (entry.element === element && entry.prop === prop) {
                known = true;
                break;
              }
            }
            if (!known) {
              state.saved.push({
                element: element,
                prop: prop,
                value: element.style.getPropertyValue(prop),
                priority: element.style.getPropertyPriority(prop)
              });
            }
            element.style.setProperty(prop, value, "important");
          }
          function restore() {
            for (var i = 0; i < state.hidden.length; i++) {
              state.hidden[i].removeAttribute("data-splayer-login-hidden");
            }
            state.hidden = [];
            for (var j = 0; j < state.saved.length; j++) {
              var entry = state.saved[j];
              if (entry.value) {
                entry.element.style.setProperty(entry.prop, entry.value, entry.priority);
              } else {
                entry.element.style.removeProperty(entry.prop);
              }
            }
            state.saved = [];
            document.documentElement.classList.remove("splayer-official-login-isolated");
            state.dialog = null;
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
          function fit(dialog) {
            var width = dialog.offsetWidth;
            var height = dialog.offsetHeight;
            if (width <= 0 || height <= 0) return;
            var viewportWidth = document.documentElement.clientWidth || window.innerWidth;
            var viewportHeight = document.documentElement.clientHeight || window.innerHeight;
            var scale = Math.min(1, Math.max(1, viewportWidth - 16) / width, Math.max(1, viewportHeight - 16) / height);
            var left = Math.max(8, (viewportWidth - width * scale) / 2);
            var top = Math.max(8, (viewportHeight - height * scale) / 2);
            setImportant(dialog, "position", "fixed");
            setImportant(dialog, "left", left + "px");
            setImportant(dialog, "top", top + "px");
            setImportant(dialog, "margin", "0px");
            setImportant(dialog, "transform", "scale(" + scale + ")");
            setImportant(dialog, "transform-origin", "top left");
          }
          function openOfficialLogin() {
            if (state.triggered || state.dialog) return;
            var trigger = document.querySelector(".top_login__link");
            if (!trigger) return;
            state.triggered = true;
            trigger.click();
          }
          function tick() {
            var root = document.querySelector(".yqq-dialog-root");
            if (!isVisible(root)) {
              if (state.dialog) restore();
              openOfficialLogin();
              return;
            }
            if (state.dialog !== root) {
              if (state.dialog) restore();
              state.dialog = root;
              ensureStyle();
              document.documentElement.classList.add("splayer-official-login-isolated");
              isolate(root);
            }
            var dialog = root.querySelector(".yqq-dialog") || root;
            fit(dialog);
          }
          if (!state.timer) {
            state.timer = setInterval(tick, 300);
          }
          tick();
        })();
    """.trimIndent()

    private val KUGOU = """
        (function () {
          var KEY = "__splayerOfficialLogin";
          var state = window[KEY];
          if (!state || state.platform !== "kugou") {
            state = window[KEY] = { platform: "kugou", dialog: null, saved: [], hidden: [], triggered: false };
          }
          var STYLE_ID = "splayer-official-login-style";
          function ensureStyle() {
            if (document.getElementById(STYLE_ID)) return;
            var style = document.createElement("style");
            style.id = STYLE_ID;
            style.textContent = '[data-splayer-login-hidden="1"]{display:none!important}html.splayer-official-login-isolated,html.splayer-official-login-isolated body{overflow:hidden!important;background:#fff!important}';
            (document.head || document.documentElement).appendChild(style);
          }
          function isVisible(element) {
            if (!element || !element.isConnected) return false;
            var style = getComputedStyle(element);
            return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
          }
          function setImportant(element, prop, value) {
            var known = false;
            for (var i = 0; i < state.saved.length; i++) {
              var entry = state.saved[i];
              if (entry.element === element && entry.prop === prop) {
                known = true;
                break;
              }
            }
            if (!known) {
              state.saved.push({
                element: element,
                prop: prop,
                value: element.style.getPropertyValue(prop),
                priority: element.style.getPropertyPriority(prop)
              });
            }
            element.style.setProperty(prop, value, "important");
          }
          function restore() {
            for (var i = 0; i < state.hidden.length; i++) {
              state.hidden[i].removeAttribute("data-splayer-login-hidden");
            }
            state.hidden = [];
            for (var j = 0; j < state.saved.length; j++) {
              var entry = state.saved[j];
              if (entry.value) {
                entry.element.style.setProperty(entry.prop, entry.value, entry.priority);
              } else {
                entry.element.style.removeProperty(entry.prop);
              }
            }
            state.saved = [];
            document.documentElement.classList.remove("splayer-official-login-isolated");
            state.dialog = null;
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
          function fit(dialog) {
            var width = dialog.offsetWidth;
            var height = dialog.offsetHeight;
            if (width <= 0 || height <= 0) return;
            var viewportWidth = document.documentElement.clientWidth || window.innerWidth;
            var viewportHeight = document.documentElement.clientHeight || window.innerHeight;
            var scale = Math.min(1, Math.max(1, viewportWidth - 16) / width, Math.max(1, viewportHeight - 16) / height);
            var left = Math.max(8, (viewportWidth - width * scale) / 2);
            var top = Math.max(8, (viewportHeight - height * scale) / 2);
            setImportant(dialog, "position", "fixed");
            setImportant(dialog, "left", left + "px");
            setImportant(dialog, "top", top + "px");
            setImportant(dialog, "margin", "0px");
            setImportant(dialog, "transform", "scale(" + scale + ")");
            setImportant(dialog, "transform-origin", "top left");
          }
          function openOfficialLogin() {
            if (state.triggered || state.dialog) return;
            var trigger = document.querySelector(".cmhead1_d5._login");
            if (!trigger) return;
            state.triggered = true;
            trigger.click();
          }
          function tick() {
            var root = document.querySelector("#KgPopupLoginBox");
            if (!isVisible(root)) {
              if (state.dialog) restore();
              openOfficialLogin();
              return;
            }
            if (state.dialog !== root) {
              if (state.dialog) restore();
              state.dialog = root;
              ensureStyle();
              document.documentElement.classList.add("splayer-official-login-isolated");
              isolate(root);
            }
            fit(root);
          }
          if (!state.timer) {
            state.timer = setInterval(tick, 300);
          }
          tick();
        })();
    """.trimIndent()

    private val QQ_ACCOUNT = """
        (function () {
          var STYLE_ID = "splayer-official-account-style";
          var timer;
          var observer;
          function ensureStyle() {
            var root = document.head || document.documentElement;
            if (!root) return false;
            if (document.getElementById(STYLE_ID)) return true;
            var style = document.createElement("style");
            style.id = STYLE_ID;
            style.textContent = '.scan-login-panel,.login-mode-switcher{display:none!important}';
            root.appendChild(style);
            return true;
          }
          function stop() {
            if (timer) clearInterval(timer);
            if (observer) observer.disconnect();
          }
          function tick() {
            ensureStyle();
            if (document.querySelector(".password-login-panel")) {
              stop();
              return;
            }
            var buttons = document.querySelectorAll("button.login-mode-switcher__item");
            for (var i = 0; i < buttons.length; i++) {
              if (buttons[i].textContent.trim() === "账密登录") {
                buttons[i].click();
                return;
              }
            }
          }
          observer = new MutationObserver(tick);
          observer.observe(document, { childList: true, subtree: true });
          timer = setInterval(tick, 50);
          tick();
        })();
    """.trimIndent()

    private val KUGOU_SMS = """
        (function () {
          var STYLE_ID = "splayer-official-sms-style";
          var timer;
          var observer;
          function ensureStyle() {
            var root = document.head || document.documentElement;
            if (!root) return false;
            if (document.getElementById(STYLE_ID)) return true;
            var style = document.createElement("style");
            style.id = STYLE_ID;
            style.textContent = '#j_kg_popup_qrcode_ct,#j_kg_popup_switch,#j_kg_popup_switch_tip{display:none!important}';
            root.appendChild(style);
            return true;
          }
          function stop() {
            if (timer) clearInterval(timer);
            if (observer) observer.disconnect();
          }
          function tick() {
            ensureStyle();
            var form = document.querySelector("#j_kg_popup_ct");
            if (form && getComputedStyle(form).display !== "none") {
              stop();
              return;
            }
            var trigger = document.querySelector("#j_kg_popup_switch");
            if (trigger) trigger.click();
          }
          observer = new MutationObserver(tick);
          observer.observe(document, { childList: true, subtree: true });
          timer = setInterval(tick, 50);
          tick();
        })();
    """.trimIndent()
}
