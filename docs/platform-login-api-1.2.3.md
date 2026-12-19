# Android 平台网页登录 API（1.2.3）

本文记录 SPlayer-Next Android 1.2.3 的**官方网页登录**：用户在原生登录页的官方 WebView 或可见授权覆盖层内自行登录，Kotlin 从系统 CookieManager 读取并校验官方域 Cookie，再以统一终态返回 TypeScript。本文重点说明 QQ 音乐、酷狗音乐、酷我音乐；当前原生配置还注册了网易云音乐、咪咕音乐，五平台共用同一套桥、来源约束与终态机制，本文不展开另外两平台的资料确认细节。

> 核对基线：2026-12-19 的当前工作区源码。原生实现汇报的 JVM 测试为 14 个测试套件、110 项通过；前端测试结果见交付汇报。**没有进行真机或模拟器的三平台在线账号 E2E**。官网 DOM、登录方式、人机验证和 Cookie 名称可能变化；自动化测试不能替代实际登录验收。

## 1. 入口速查

| 平台     | 官方固定起始 URL（`PlatformLoginConfig.get`） | 应用内打开方式                                                             | 原生 success 的凭据判据                                                                                                                                                     | 验证无法完成时的应用内替代                                                                                            |
| -------- | --------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 酷我音乐 | <https://www.kuwo.cn/>                        | 设置 →「平台登录」的酷我账号卡片，或 `NavUser` 头像弹窗选择酷我 → 网页登录 | `userid` 为正整数且 `sid` 或 `websid` 非空；仅写原生 Cookie 罐后本地读回，不请求远程资料                                                                                    | 「Cookie 登录」写自己已有官方会话；仍只做本地校验，显示「凭据已保存（未验证）」，不代表服务器确认有效                 |
| 酷狗音乐 | <https://www.kugou.com/>                      | 同上，选择酷狗 → 网页登录                                                  | `token` / `t` / `KuGouToken` / `kugou_token` 任一非空，且 `userid` / `userId` / `uid` 为正整数；之后还须官方账号资料接口确认                                                | 「Cookie 登录」；先本地检查，再经官方资料接口确认。没有代过验证或保证成功的新会话来源                                 |
| QQ 音乐  | <https://y.qq.com/>                           | 同上，选择 QQ 音乐 → 网页登录                                              | `uin` / `p_uin` / `wxuin` / `luin` 去前导 `o` 后为正整数，且 `qm_keyst` / `qqmusic_key` / `qqmusic_key_hq` / `p_skey` / `skey` / `pskey` 任一非空；之后还须官方资料接口确认 | 「Cookie 登录」；先本地检查，再经官方资料接口确认。Android 弹窗未注册扫码选项，不能把桌面版微信二维码入口写成手机替代 |

固定 URL 只是官方起始页；官网可在**该平台白名单内**继续导航。酷我固定从 `www.kuwo.cn` 的**电脑版首页**进入：`PlatformLoginConfig` 的 `desktopUserAgent=true`，由桌面 UA 取得官方电脑版 DOM、登录弹层与官方接口；不把 `m.kuwo.cn` 的 mobile 重定向作为目标页，`m.kuwo.cn` 仅保留在原有的官方域、Cookie 根和成功域配置中。Cookie 名称是校验字段，不是示例凭据。不要向文档、issue、测试或日志提交真实 token、Cookie、验证码、密码、账号标识明文，也不要公开含这些信息的完整截图或 URL。

## 2. 在应用里打开网页及手动登录步骤

### 2.1 实际调用链

1. **入口**：`CurrentPlatformAccount.vue` 选择账号卡片；`PlatformAccount.vue` 的 `handleLogin` 调用 `getPlatformAccountAdapter(platform)`。或 `NavUser.vue` 打开 `PlatformLoginDialog.vue`，其 `handleWebLogin` 调用同一适配器。Android 适配器由 `src/apis/login/android.ts` 的 `androidPlatformAccountAdapters` 提供：`openWebLoginDetailed` 使用详细终态，旧 `openWebLogin` 只返回布尔值；设置卡片与头像登录弹窗都优先调用 Detailed，只有适配器未提供时才走旧接口兼容。两处共用 `src/utils/platformLoginFeedback.ts` 的 `describePlatformLoginFailure`，都展示原生状态与脱敏原因；保留的旧布尔薄包装仅用于接口兼容，不能表达取消、超时与错误的区别。
2. **清理旧会话**：详细接口 `openAndroidWebLoginDetailed` → `window.api.apis.openLoginWeb(platform)` → `src/platform/android/online/index.ts` 的 `createOnlineApisApi().openLoginWeb` → `platformAuth.ts` 的 `openPlatformLogin`。后者先 `clearPlatformSession(platform)` 清系统 WebView 目标域 Cookie、平台 WebStorage 和 OkHttp 罐中该平台条目；网易云另清其渲染层镜像。清理异常返回 `error` / `bridge-error`，不会再开登录页。
3. **桥接**：`src/platform/android/plugins/http.ts` 的 `httpPlugin.openPlatformLogin({ platform })` → `android/app/src/main/java/com/splayer/next/plugins/SplayerHttpPlugin.kt` 的 `openPlatformLogin(call)`。插件从固定 `PlatformLoginConfig` 取规格并启动 `PlatformLoginActivity`，不接收渲染层传入的任意 URL；旧版网易云才回退 `NeteaseLoginActivity`。
4. **原生网页**：`PlatformLoginActivity.onCreate` 读取规格、建立 WebView；需要统一主题首帧遮罩的平台另设不透明覆盖层。`configureWebView` 应用导航白名单、Cookie/脚本策略；`installPageMessageBridge`、`installPlatformDocumentStart`、`injectPlatformScripts` 加载状态脚本及平台适配。`window.open` 由 `WebChromeClient.onCreateWindow` → `createPopupWindow` → `configurePopupWebView` 接管为可见二级覆盖层。实现细节见第 3、4 节。
5. **凭据判定与回传**：`cookiePoller` / `checkCredentialAndFinish` 在可信阶段调用 `collectOfficialCookie`，合并 `PlatformWebCookies.read(platform)` 与当前官方主页面 `CookieManager.getCookie`，再由 `PlatformLoginPolicy.hasCredential` 校验。只有成功时 `finishWithCredential` → `finishWithResult` 才在结果 Intent 写入 `cookie`；其余终态只写状态、原因和脱敏文案，见 `PlatformLoginFlowPolicy` 与 `PlatformLoginBridgePolicy.resolve`。
6. **保存与归一化**：`SplayerHttpPlugin.handlePlatformLoginResult` 通过 `PlatformLoginBridgePolicy.resolve` 校验原生结果；仅 `success` 时先 `savePlatformCookies(spec, cookie)` 到原生罐，再 `call.resolve({ status, reason, message, cookie? })`。`openPlatformLogin` 调共享 `normalizeNativePlatformLoginResult` 兼容旧布尔/cookie 返回，并优先采用新 `status/reason/message`。成功还要通过 `parsePlatformCookies`、`credentialIssue` 等检查；酷我读回本地罐，QQ/酷狗调用 `verifyPlatformLogin` 等官方资料接口。`PlatformLoginDialog` 成功后进入 `verifying`，`refreshPlatformAccount` 取得资料后发出 `success` 并关闭登录弹窗；设置卡片成功后刷新资料并显示成功 toast。两处失败都保留重试入口。旧布尔薄包装不能保留这些终态。

### 2.2 用户怎样打开官方网页并手动登录

- **仅在应用内参与登录**：按 2.1 的「网页登录」。顶部状态会显示“正在打开…登录页”“正在加载登录页 N%”“请在网页内完成登录 · 剩余 N 秒”等；用户只操作官方控件，应用不预填账号、密码或验证码。
- **查看公开网页**：也可在普通手机/电脑浏览器直接打开 1 表中的 URL，按官网当前展示的入口查看登录方式。该浏览器自己的会话不会自动写入 SPlayer-Next 的 WebView 或 OkHttp 罐；不要把“浏览器已登录”当成应用已登录。想在应用里完成，仍需打开应用的网页登录或使用 2.3 的手动 Cookie 回退。开发者查看实际调用，使用第 8 节源码索引及第 6 节日志。
- **原生页返回规则**：主页面顶部「取消」始终结束登录为 `canceled` / `user-canceled`。系统 Back 在有可见二级授权层时先关闭最上层，只回到主网页；主页面有历史则先回退；无弹窗且无历史才取消。网页 `window.close` 或点二级授权层「返回」只撤下授权层；原生先复核 Cookie，已有完整凭据仍可成功，否则主页显示可重试提示，不把关闭授权层误当成整个登录取消。网页脚本提示的 `user-canceled` 也只表示官网弹层关闭的提示，不直接结束 Activity。

### 2.3 人机验证无法完成时：明确回退与限制

1. **不代过验证**：滑块、点选、旋转、短信/邮箱验证、设备确认、扫码确认等只在平台官方页面内由本人完成。没有自动识别、打码平台、验证码代收、绕过接口、伪造终端状态或保证通过的方案。酷狗官方登录页内嵌的腾讯验证码只放行精确的 HTTPS 子帧资源（4.2）；其他平台、其他域仍按白名单拦截，主帧也不能被验证码域替换；不能声称所有 CAPTCHA 已验证可用。页面尚未形成终态时应用也不会自动判断“验证码失败”，只有实际成功、取消、超时或原生错误才结束。
2. **可选择官网提供的另一种合法方式**：仍在官方页内切换官网展示的密码、短信、扫码、QQ/微信授权等自有方式；可用性由官网和账号状态决定。
3. **应用内回退「Cookie 登录」**：可在登录弹窗或账号卡片打开手动输入；原生登录页进行中时按钮可能禁用，先完成、取消或等其关闭。用户仅使用**自己已经正常登录的官方网页会话**，按平台当前官方流程导出浏览器为该平台域保存的会话字段，然后在应用本地对话框确认。不要购买、共享或提交他人的会话；不要把账号密码填进 Cookie 框，也不要把 Cookie 发到聊天、文档、测试或 issue。临时输入提交给本地 `setCookieDetailed` / `setPlatformCookie`，成功后清空；失败保留供本人更正或关闭。该回退不能绕过风控、不能制造新会话，也不保证过期字段有效。
4. **平台差异**：酷我本地检查后保存，只显示「凭据已保存（未验证）」，实际接口若拒绝需重新登录；酷狗与 QQ 还须官方资料接口确认，接口明确未登录或全部异常会清会话并提示失败。QQ 的专用微信扫码替代提示只在适配器同时有扫码选项时出现；Android 当前没有注册 `qrLoginOptions` / `qrLogin`，因此手机不会出现桌面版专属二维码提示。Detailed 界面在 `timeout` 或 `error` 且存在其他方式时显示通用“网页登录不可用时，可改用下方其他方式登录”；「Cookie 登录」按钮本身始终作为可用入口显示（网页流程进行中禁用）。
5. **不静默失败**：原生顶部状态显示倒计时、凭据提取或拦截提示；终态有明确 UI。Detailed 弹窗和设置卡片都通过 `describePlatformLoginFailure` 映射状态与本地化提示，`sanitizePlatformLoginMessage` 把原生脱敏说明压成单行、去首尾空白并截到最多 160 字符；取消为中性提示，超时为警告，错误为红色。弹窗和账号卡片都有内联 `alert/status` 反馈及 toast，手动 Cookie 对话框也在提交失败后保留可读原因；不能再把较重试失败的设置卡片当成只有布尔值。不能把旧路径的 `false`、仅本地酷我凭据或界面元数据当成已验证账号。

## 3. 原生网页约束、脚本与最终判定

### 3.1 固定域、WebView 与可见授权窗口

`PlatformLoginConfig` 固定平台 URL、Cookie 域与成功域；`PlatformLoginWebPolicy` 只接受该平台白名单内 HTTPS（默认 443），拒绝带用户信息、非默认端口、反斜杠、尾点等歧义地址。应用打开 JavaScript、DOM Storage、数据库、图片和官网多窗口；不忽略 TLS 错误、不做 HTTP/HTTPS 混合加载、禁止 file/content 读取。

| 平台     | `allowedHosts`                   | `successHosts`（触发原生复核的页面域）                | `cookieUrls` 根（用于读取/清理）                                                                                       |
| -------- | -------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| QQ 音乐  | `*.qq.com`、`open.weixin.qq.com` | `y.qq.com`                                            | `y.qq.com`、`u.y.qq.com`、`c.y.qq.com`、`graph.qq.com`、`ptlogin2.qq.com`、`xui.ptlogin2.qq.com`、`open.weixin.qq.com` |
| 酷狗音乐 | `*.kugou.com`                    | `www.kugou.com`、`m.kugou.com`、`staticssl.kugou.com` | `www.kugou.com`、`m.kugou.com`、`login.kugou.com`、`passport.kugou.com`、`login-user.kugou.com`、`staticssl.kugou.com` |
| 酷我音乐 | `*.kuwo.cn`                      | `www.kuwo.cn`、`m.kuwo.cn`                            | `www.kuwo.cn`、`m.kuwo.cn`、`passport.kuwo.cn`、`login.kuwo.cn`                                                        |

- **主 WebView、iframe 与受信验证码子帧**：仍是同一个 `PlatformLoginActivity` 的官方登录页。`allowNavigation(uri, mainFrame)` 对主帧及普通子帧只允许当前平台官方 HTTPS；只有 `!mainFrame` 才额外调用 `isAllowedEmbeddedUrl`，它先接受官方 HTTPS，再精确匹配 `trustedFrameHosts`。当前只有酷狗配置 `turing.captcha.qcloud.com`、`turing.captcha.gtimg.com`，且只允许 HTTPS；其他子帧、子域后缀伪造、HTTP、其他平台（包括酷我）都拒绝，任何主帧也都不能改为验证码域。这是加载官方页面所需的资源，不是验证绕过：验证仍由用户在可见的官方控件完成。其他非官方目标不加载、不拉起其他 App；被拒主帧会节流更新顶部状态并提示，被拒子帧只写 warning，不改变主状态或 Toast。提示只含 scheme、host，不含完整查询串，是持续交互中的提示，不是终态。`PlatformLoginWebPolicy.isKugouLoginReturn` 精确识别 `staticssl.kugou.com` 的 `/common/html/login/regok.html` 作为授权回传页，避免把普通首页当成功。
- **二级授权层**：QQ、酷狗等桌面官方页通过 `window.open` 打开的登录/授权页，由 `createPopupWindow` 建成覆盖在主页上方的**可见 WebView**，带「返回」、平台授权标题及加载/拦截/失败状态；保留真实 opener、JS/DOM/第三方 Cookie/多窗口，可继续打开嵌套官方页。最多 4 个并存，超限提示“授权窗口已达上限，请先返回并关闭已有窗口”。不是整页替换，也不是后台隐藏 WebView。弹窗走独立的 `allowPopupNavigation`，只放行当前平台官方 HTTPS 或内部占位地址，**不含 `trustedFrameHosts` 例外**；拦截显示在弹窗标题和 Toast，不终止整个登录。
- **视口与主题**：`usesDesktopPhoneLayout` 对 QQ/酷狗/酷我这些 `desktopUserAgent=true` 的平台在所有已允许官方页面保持手机宽度所需视口，避免缩成整页桌面；`shouldAdaptPopup` 只在平台配置的 `phoneLayoutHosts`（QQ `y.qq.com`、酷狗 `www.kugou.com`、酷我 `www.kuwo.cn`、咪咕 `music.migu.cn`）运行对应弹框适配或主题。`requiresThemeCover` 仅对 QQ、酷狗、咪咕返回 `true`：Activity 才把 WebView 设为 `alpha=0` 并叠不透明首帧遮罩，等脚本写就绪标记或发 `ready` 后撤下。酷我不设首帧遮罩，电脑版官网首屏直接可见，由用户点击官方登录入口；官方登录弹层出现后才应用酷我主题并发 `ready`，不把“先打开弹层”变成显示首屏的前置条件。网易云同样不使用遮罩。主题是视觉与官方入口处理，不参与凭据判定。

### 3.2 来源受限脚本、nonce 与页面阶段

实现位于 `PlatformLoginScripts.kt` 和 `PlatformLoginActivity.kt`。Kotlin **每 Activity 会话**用 SecureRandom 生成 16 字节随机数，编码为 32 位小写 hex nonce；只在注入脚本闭包与私有页面消息中使用，不写 Intent、视图属性或日志。native 以 `MessageDigest.isEqual` 常量时间核对 nonce，再校验消息类型、阶段、可选原因及官方来源。

- **现代 WebView 的桥**：`WebViewCompat.addDocumentStartJavaScript` 注入带会话 nonce 的状态/适配脚本，`addWebMessageListener` 仅对 `PlatformLoginWebPolicy.allowedOriginRules(config)` 生成的官方 HTTPS 域规则安装 `window.splayerPlatformLogin`。监听器把 `message.data`、`sourceOrigin` 与 `isMainFrame` 交给 `handlePageMessage`；原生检查消息是字符串、nonce 常量时间相等，并由 `PlatformLoginFlowPolicy.parsePageEvent` 再校验来源、类型、阶段和原因。`isMainFrame` 只用于诊断，不是成功条件。
- **旧 WebView 的消息 relay，不是轮询队列**：仅在 `WebViewFeature.WEB_MESSAGE_LISTENER` 不可用或安装异常时，Activity 用 `addJavascriptInterface(FallbackPageBridge, "__splayerPlatformLoginNative")` 注册私有对象；它的 `@JavascriptInterface fun post(payload)` 只接受 1–4096 字符，并 `mainHandler.post` 回主线程，在 Activity 未完成且对应主页面/可见弹窗仍有效时调用 `handlePageMessage`。relay 优先用 `addDocumentStartJavaScript` 按同一官方允许来源规则注入；只有该文档起始能力也不可用时，才把状态记为 `relayDeferred`，于页面完成时用一次 `evaluateJavascript` 补注入，不是定时轮询，也不存在全局消息数组或原生定时 drain。脚本/消息的允许来源仍限于 `allowedHosts`（包括酷狗回传子帧 `https://staticssl.kugou.com`），**不因加载验证码而扩展到 `turing.captcha.qcloud.com` / `turing.captcha.gtimg.com`**：`trustedFrameHosts` 只用于受信子帧资源加载，不进入 `allowedOriginRules`、`documentStartOrigins` 或 `isAllowedOrigin`，不向验证码子帧注入脚本、不把其消息当官方通知。子帧的合法 nonce 消息可经 relay 送达，不再按 `window.top !== window` 丢弃。原生仍校验 nonce、官方来源及阶段枚举，`isMainFrame` 仍只作诊断。
- **旧 WebView relay 的能力与边界**：`buildRelayScript` 先保存原始 `JSON.parse`、`JSON.stringify`、`Object.freeze`、`Object.defineProperty` 与绑定后的原生 `post`，再安装冻结且属性不可写、不可重配置的 `window.splayerPlatformLogin.postMessage`。它只接受固定 `type`、等于当前会话 nonce 的输入，清洗后仅转发 `type`、`phase`、可选字符串 `reason`、`nonce`，不转发 Cookie、任意字段或异常文本；随后尽力 `delete window.__splayerPlatformLoginNative`。若平台属性不可删，该原始名称可能仍在，但原始入口本身不含 nonce，原生仍以每次会话随机值校验，未获授权来源或未持 local nonce 的消息不能成为有效阶段通知。该机制面向仍支持 `addJavascriptInterface` 的旧 WebView；若连该入口也无法安装，桥不可用，原生 CookieManager 轮询仍可独立完成登录，否则由取消/90 秒超时给出终态。
- **首次捕获、后续改全局对象无效**：状态/主题脚本在首次求值时把 `JSON.stringify` 与已安装的 `window.splayerPlatformLogin.postMessage` 绑定保存；后续页面替换 `JSON.stringify`、覆盖或另造同名全局 bridge，不会重新连接该脚本的发送器，也不会新增原生消息（fail-closed）。这不等于页面崩溃：原生凭据判定不依赖页面通知，`cookiePoller` 仍可独立成功。nonce 只在脚本闭包和消息字段中，不进 `window` 可枚举状态、`localStorage`/`sessionStorage`、DOM、Intent、视图或日志；旧 relay 的页面对象只暴露不泄露 nonce 的受检 `postMessage`。
- `statusScript(platform, nonce)` 只报告 `{ type: "splayer-platform-login", phase, reason?, nonce }`：`type` 为固定 `splayer-platform-login`，阶段为 `ready` / `returning` / `blocked` / `error`。它不通过此桥回传 Cookie 值。`returning` 只允许 `completed`；`blocked` 只允许 `user-canceled` / `navigation-blocked`；`error` 只允许 `webview-unavailable` / `navigation-blocked` / `credential-missing` / `bridge-error`；其余按原生策略丢弃或归一为 `bridge-error` 提示。消息不能自行制造成功、取消、超时终态。
- `forPlatform` 与 `documentStartScript` 都先组合 `statusScript`，再按平台添加适配：QQ 的 `forPlatform` 添加 `QQ_THEME`，`documentStartScript` 还添加 `QQ_GRAPH_THEME`；酷狗的 `forPlatform` 添加 `KUGOU`，`documentStartScript` 还添加 `KUGOU_FRAME_THEME`、`KUGOU_RETURN_FRAME`；酷我的两者都添加顶层 `KUWO` 主题，咪咕另有 `MIGU` 与 `MIGU_PASSPORT_THEME`；网易云的这两个组合入口不注入主题脚本。`statusScript` 的 `autoReady` 仅网易云为真；QQ/酷狗/咪咕等待各自主题就绪后撤首帧遮罩；酷我不设遮罩，只有 `KUWO` 检测到官方登录弹层后才设置 `window.__splayerOfficialLoginReady="kuwo"` 再经私有通知器发 `ready`。主题适配只改变官方页的展示或既有入口处理，不改写为自有密码收集器，不模拟提交或代勾协议，不把凭据发到自有服务器。主题子帧的提示同样经受检通道并经来源校验，不承载凭据。
- **所有页面阶段都只是提示或复核时机**：`ready` 只撤下仍存在的主题首帧遮罩、清除阻断提示并刷新状态；酷我无遮罩时不会改变已可见的首屏，也不代表登录成功。`returning` 先调用 `checkCredentialAndFinish`，无完整原生凭据才进入一次性的 12 秒提取宽限；`blocked` 先复核，再显示可重试提示，保留官方页、计时和手动操作；`error` 只记录脱敏原因与更新提示，**不直接结束 Activity**。`PlatformLoginFlowPolicy.parsePageEvent` 校验消息，`onPageReady` / `onPageReturning` / `onPageBlocked` 处理；`handlePageMessage` 永不从页面文案或 `document.cookie` 取最终成功凭据。
- 原生另有独立 Cookie 轮询：`cookiePoller` 每 500ms 在主页面或可见授权层地址落入 `successHosts` 时调用 `checkCredentialAndFinish`。若 JS 的 `document.cookie` 因 HttpOnly/作用域看不到字段，原生 CookieManager 仍能读取，故不以 JS 能读到作为成功前提；但若页面长期停留在允许但非成功域的官方页且 JS 也无法发出可信 returning，原生轮询不会仅凭该地址提前完成，最终可能到 90 秒超时。详见各平台限制。

### 3.3 当前代码时序

```text
设置平台卡片 / NavUser 头像弹窗
  → PlatformAccount.handleLogin / PlatformLoginDialog.handleWebLogin
  → Android adapter 的 openWebLogin / openWebLoginDetailed
  → createOnlineApisApi.openLoginWeb → openPlatformLogin: 清目标平台旧会话
  → httpPlugin.openPlatformLogin → SplayerHttpPlugin.openPlatformLogin(call)
  → PlatformLoginActivity.onCreate: 固定配置、受控 WebView、官方页、受限脚本
  → 用户操作官方页 / 官方 iframe / window.open 可见授权层
  → 原生 CookieManager 合并校验 + JS 仅发阶段提示
  → finishWithResult(RESULT_OK, status/reason/message，仅成功附 cookie)
  → SplayerHttpPlugin.handlePlatformLoginResult → PlatformLoginBridgePolicy.resolve
  → 成功才 savePlatformCookies 到原生罐 → call.resolve(payload)
  → openPlatformLogin → normalizeNativePlatformLoginResult → 校验/读回/官方探测
  → adapter Detailed 返回 → 共用失败映射 → 弹窗或设置卡片反馈；成功则刷新资料并关闭弹窗
```

`normalizeNativePlatformLoginResult` 优先保留新 `status`；旧结构没有 status 时，旧非空 cookie 视为 `success/completed`，旧取消布尔映射 `canceled/user-canceled`，缺失或不出具凭据则 `error/credential-missing`，null/undefined 归 `error/bridge-error`。原生 `PlatformLoginBridgePolicy.resolve` 的规则见 5.1。

### 3.4 凭据的内存与本地保存边界

- **内存**：成功时原生将 CookieManager 中可信官方域的字段合成字符串，仅随成功结果的 `cookie` extra 到插件；插件先持久化，再把同一字符串交回 JS Promise。`openPlatformLogin` 在局部变量、解析字典中检查字段，界面只接收资料对象（昵称/头像/ID 等），不显示 Cookie。手动 Cookie 也由用户明确提交给本地接口。JS 的凭据副本通常是短期内存值，不是安全擦除器，不能保证立即覆写字符串或 GC 时清零。
- **原生持久罐未加密**：`PersistentCookieJar` 把 Cookie 的名称、值、域、路径、过期与 Secure/HttpOnly/hostOnly 等序列化到应用私有的 `SharedPreferences("splayer_http")` 的 `cookies` JSON。没有用 Keystore/EncryptedSharedPreferences 或额外应用层加密；主要依赖 Android 应用沙箱、设备锁屏与存储保护。备份、root 或应用数据读取可能暴露内容，不能称为“已加密保存”。
- **作用域改写**：`savePlatformCookies(spec, cookie)` 将返回的名值对写入该平台 `baseDomain`、根路径，不保留原始 host/path 和 Secure/HttpOnly 属性；业务 OkHttp 请求可能从该基础域及其子域携带它们。这是独立于 WebView Cookie 的副本：打开下一个登录前和登出时分别清目标平台，清理前两份都可能有值。`getPlatformCookies` 从该罐重建当前有效项，不读取 WebView 数据库。
- **展示边界**：读回或日志只验证字段是否存在/满足校验，不输出实际值。酷我占位资料是本应用的本地标记，不发送给官网，也不是官方昵称/头像/等级证明。

## 4. 分平台实现差异

### 4.1 QQ 音乐

- **入口与脚本**：固定 `https://y.qq.com/`，桌面 UA，`allowedHosts` 为 `*.qq.com` 加 `open.weixin.qq.com`。`PlatformLoginScripts` 的 `forPlatform` 组合 `statusScript` 与 `QQ_THEME`，`documentStartScript` 再添加 `QQ_GRAPH_THEME`；`QQ_THEME` 适配 `y.qq.com` 的官方登录展示，`QQ_GRAPH_THEME` 用于官方登录 iframe，均只做展示与打开时机。用户可在官方登录框用官网展示的 QQ/微信授权、扫码或密码方式自行登录；不从应用注入密码、不代答验证码。
- **官方授权窗口**：官方页 JS 请求的 `window.open` 二级授权/登录（包括其中的官方登录和人机验证页面）由可见授权 WebView 承载，可交互并继续打开嵌套官方页。它只允许本平台配置的官方 HTTPS 域，例如 `*.qq.com`、`open.weixin.qq.com`；若某类 CAPTCHA 被官网放到其他域，原生会显示拦截提示，**没有证据表明所有 QQ 挑战均能在此白名单内完成**。不要把旧的“只让主 WebView 加载首个 URL”当当前行为。
- **成功与返回**：轮询在页面或授权层地址位于 `y.qq.com` 时读取并合并官方 Cookie；若 QQ 授权在 iframe 内完成而没有独立成功页，仍由原生 CookieManager 判据决定。`QQ_THEME.tick()` 约每 200ms 观察官网弹层：消失 1500ms 发可重试 `blocked/user-canceled`，入口不存在或点击后 8000ms 未出现弹层发 `blocked/navigation-blocked`；两者先触发原生复核，不是终态。成功由原生判据 `uin` 等有效正整数 + 音乐密钥成立后结束 Activity，不加载或跳转音乐主页；回到原设置卡片或头像弹窗后 `refreshPlatformAccount`，再经官方资料接口确认、显示成功。
- **取消、超时、错误**：顶部取消→`canceled/user-canceled`；关闭二级授权层或官网自身弹层只回主页并提示可重试，不终止；主页面无弹层且无历史时 Back 可取消。90 秒未成功→`timeout/login-timeout`。主 WebView 顶层网络/HTTP/TLS/渲染失败→`error/webview-unavailable`；弹窗网络/HTTP 错只在弹窗内提示，SSL/渲染进程退出只关闭弹窗并提示，不当作主流程终态。页面 `error` 事件不终止。
- **应用确认与替代**：原生 success 后应用本地检查字段，`verifyPlatformLogin` 最多 6 次、每次间隔 700ms 调官方资料接口；全部异常→清理并报网络错误，明确匿名→清理并报校验失败。人机验证无法完成时，取消后可用 2.3「Cookie 登录」，它也要走官方资料确认，不能绕过账号风控。Android 没有桌面微信二维码备选；通用回退提示只在 Detailed 的 timeout/error 且可用其他方式时出现，不能把“显示提示”说成验证码自动解决。

### 4.2 酷狗音乐

- **入口与脚本**：固定 `https://www.kugou.com/`，桌面 UA，白名单 `*.kugou.com`，Cookie 根见 3.1 表。`forPlatform` 组合 `statusScript` 与 `KUGOU`，`documentStartScript` 再添加 `KUGOU_FRAME_THEME`、`KUGOU_RETURN_FRAME`，仅在官方允许来源工作。`KUGOU.tick()` 约每 200ms 查找并点击官网 `.cmhead1_d5._login`，出现 `#KgPopupLoginBox` / `#loginIframe` 后放大并适配为手机可操作区域；官网改版找不到入口时 8 秒发 `blocked/navigation-blocked` 提示，继续允许用户手动找官方入口，不把提示直接判失败。酷狗官网可能出现滑块、短信或扫码等人机验证，这些只由用户在官方页面自行完成，脚本不识别或代答。
- **官方登录页的腾讯验证码子帧**：实测酷狗官方登录页会通过 HTTPS 加载 `turing.captcha.qcloud.com` 的脚本资源和 `turing.captcha.gtimg.com` 的验证模板子帧（如 `/TCaptcha.js`、`/1/template/drag_ele.html`），此前被视为非官方资源是误判。`PlatformLoginConfig.trustedFrameHosts` 仅配置这两个精确主机；`isAllowedEmbeddedUrl` 要求 HTTPS 且仅由主登录 WebView 的 `!mainFrame` 分支调用。它们不是平台官方域：`isAllowedUrl`、`isAllowedEmbeddedUrl` 对酷我等其他平台不放行，主帧到这些域会被拦截，`isSuccessPage` 不认它们，脚本来源和消息来源也不认它们；授权弹窗仍只走官方域规则。验证码内容由腾讯/酷狗官方页面呈现，用户本人在官方 UI 内完成，应用只解除误拦截，不绕验证、不代答、不伪造验证结果。
- **不跳首页、不靠首页成功**：脚本不通过 `location.href` / `replace` 把官网导航到酷狗首页。登录弹层就是主官方页上的官方 iframe 时，用户在其中用酷狗账号、手机号、扫码等官网自有方式完成验证；需要 `window.open` 的授权/挑战使用可见二级 WebView。`KUGOU_RETURN_FRAME` 仅在非顶层、`staticssl.kugou.com`、路径 `/common/html/login/regok.html` 时发 `returning/completed`；原生 `isKugouLoginReturn` 同样识别它。普通返回 `www.kugou.com` 首页或静态回传域名本身不等于成功，必须原生 CookieManager 通过字段校验。
- **成功与返回**：成功判据为酷狗 token 类字段非空且 `userid` 等为正整数，之后应用官方资料接口确认。成功后只 `finish` 登录 Activity，正常回到原应用界面及原登录弹窗，不把主 WebView 指向主页。应用层还要 `savePlatformCookies` 后经 `fetchKugouProfile` 等确认，确认前不能宣称最终登录完成。
- **取消、超时、错误**：用户关闭官网登录 iframe/弹层超过约 1500ms，脚本先在有可读凭据时发 returning，否则恢复原官网页面并发 `blocked/user-canceled`；原生先复核，无凭据仅显示“登录弹窗已关闭，可在官方页面内重新点击登录 · 剩余 N 秒”，保留重试。可见二级授权层「返回」/`window.close` 或 Back 只撤下最上层，先复核原生凭据，失败提示并留在主页；不等于顶部取消。顶部取消→`canceled/user-canceled`；90 秒→`timeout/login-timeout`；主 WebView 不可用类错误→`error/webview-unavailable`，弹窗加载/SSL/渲染问题仅影响该授权层。页面 `blocked/navigation-blocked` 同样是提示，不等同协议终态 `error/navigation-blocked`。
- **应用确认与替代**：与 QQ 一样 6 次×700ms 官方资料验证，失败清理不静默成功。验证码无法完成时，只用官方页展示的其他合法通道或取消后用「Cookie 登录」写自己已有官方会话；仍需官方资料接口认可，不能通过手动字段伪造或第三方授权绕过挑战，该回退不能绕过官网风控。Android 没有独立扫码登录备选。

### 4.3 酷我音乐

- **入口与脚本**：固定 `https://www.kuwo.cn/`，`desktopUserAgent=true`，从电脑版官方首页取得官方 DOM、登录 UI 和官方接口；允许 `*.kuwo.cn`，成功域仍为 `www.kuwo.cn`、`m.kuwo.cn`，不把 `m.kuwo.cn` 的 mobile 重定向作为目标页。`PlatformLoginScripts.forPlatform("kuwo", nonce)` 与 `documentStartScript("kuwo", nonce)` 都返回 `statusScript` 加 `KUWO`；脚本仅由原生注入到允许的官方 HTTPS 来源，且 `KUWO` 有 `window.top !== window` 守卫，只处理顶层。
- **首屏直接可见与弹层主题**：`requiresThemeCover` 不包含 `kuwo`，`PlatformLoginActivity` 不对酷我 WebView 设 `alpha=0`，也不添加不透明首帧遮罩；电脑版官网首屏直接显示，用户可立即操作官网，不需要先由主题脚本接管，更不需要先打开登录弹层。`KUWO.tick()` 约每 160ms 检查：未发现 `.reg_login` 时只由 `ensureEntryStyle()` 给官网原有 `.header .nav_r .reg_text` 登录入口安装紧凑的可见样式，不创建替代入口、不自动点击任何登录入口或控件；用户打开官方登录弹层、页面出现 `.reg_login` 且其中有 `.inner` 后，`reveal()` 才应用奶油黄主题、统一头部/底部、标记控件展示阶段并设置就绪标记通知 `ready`。`ready` 只表示官方登录弹层已出现且主题已注入，不表示首屏已就绪或凭据有效。原生页顶部保留等待/进度/取消；脚本不把页面导航去主页，不依赖打开首页本身成功。Android 真机的桌面 UA 实测存在内外视口不一致：`innerWidth/innerHeight` 可为 `1000×1827`，而 WebView 实际可见的 `documentElement.clientWidth/clientHeight` 为 `393×718`；官网原有的 `100vw/100vh` 与相对布局视口的固定定位会把入口和弹层算到屏幕外。`KUWO` 的 `syncLayout()` 从 `clientWidth/clientHeight` 写入 `--splayer-kuwo-viewport-w/h`，`tick()` 与 `ensureStyle()` 刷新；登录弹层使用这两个变量限定实际可见宽高，原有 `.header .nav_r .reg_text` 则以 `left:calc(var(--splayer-kuwo-viewport-w,100vw) - 108px)`、`right:auto` 固定到可见区域右侧，仍由用户点击官方入口。这里的 `100vw/100vh` 只是变量尚未写入时的回退，不再把布局视口当作手机可见宽度。
- **官方控件与接口边界**：主题只调整官方登录弹层的样式与展示，保留官方登录 DOM、协议勾选、输入控件、错误提示和提交链路。酷我官网页面自行调用其验证码/短信与账号登录接口（如 `/api/common/captcha/getcode`、`/api/sms/mobileLoginCode`、`wapi.kuwo.cn/api/www/login/loginByKw`、`wapi.kuwo.cn/api/www/login/loginByMobile`）；应用脚本不直接 fetch 这些登录接口，不预填用户名/密码、不代勾协议、不代替用户点击提交、不直接写 Cookie 或伪造登录响应。官方真实账号入口是 `.platforms` 内带 `.icon4` 的 `.item`，官方点击处理为 `kuwoLogin()`；`kuwoLogin()` 先检查用户是否同意协议。`refine()` 仍给带 `.icon4` 的入口加 `splayer-kuwo-account` 标记，也标记带官方图形验证码的验证码行与登录阶段，但当前主题 CSS 不再按该标记筛选或隐藏其他官方登录方式，协议 label、验证码、快捷登录、自动登录、提交、其他官方登录入口及 `.bottom_plat` 三图标均保留。官方关闭/返回（`.platforms .top` 及其子 `i`、`.account .tab > .iconfont`）、忘记密码（`.forget`）和注册（`.reg_btn`）等有功能控件不再被主题 CSS 隐藏，仍为可显示、可点击的官方控件；原位于这些节点上的隐藏/强制可见规则均已撤销，底部图标的 `background` 简写覆盖改为 `background-color`，不遮盖官方图标。当前 KUWO 主题 CSS 唯一的 `display:none` 是 `.tab_con > .img`：官网空 `alt`、无子节点、无事件监听的 `login_bg2` 装饰图片，不是输入、按钮、验证码或登录控件；不把它写成二维码登录，也不据此声称删除任何官方内部字段或实现。自动点击已完全移除，不代勾协议或自动打开，由用户手动点击入口、勾选并完成验证码和提交。若官网改版使 `.header .nav_r .reg_text`、`.reg_login` 或 `.inner` 不再匹配，只会导致入口/弹层主题或 `ready` 不生效：酷我没有首屏遮罩或等待主题才显示的门槛，官方首页仍已可见，主题 CSS 也不隐藏上述有功能控件；原生 CookieManager 判定可独立成功，但实际官网布局、入口和登录是否仍可用需按改版重新验证，不能写成保证。
- **成功判定与超时边界**：JS `hasCredential` 只看可读的 `userid` 正整数及 `sid`/`websid` 非空，满足才发 returning；`KUWO` 的 `ready` 仅表示检测到官方登录弹层并注入主题，不产生成功，首页先行可见也不依赖该消息。原生 `cookiePoller` 每 500ms 在主页面或授权层地址属于成功域时独立 `checkCredentialAndFinish`，从 CookieManager 读取（包括 HttpOnly）并与 config Cookie 域合并，再由原生 `PlatformLoginPolicy.hasCredential` 校验。可信 returning 立即触发一次原生复核；无完整凭据时进入最多 12 秒的提取提示宽限，重复提示不续期；宽限结束只回到等待状态、继续原生轮询和人工操作，**不凭空报错或无限加载**，最终成功、取消或 90 秒总时限结束。限制：若官网登录后只停在 `passport.kuwo.cn` 等允许但非成功域，且 JS 因 HttpOnly 等不能发出可信 returning，纯原生轮询不会在该地址提前完成；应让官网按自身流程返回 `www.kuwo.cn` / `m.kuwo.cn` 或由官方页实际发出可信提示，否则会明确超时而不是假成功。
- **成功后的本地含义**：原生 success 仅代表 `userid` 与 `sid`/`websid` 字段已满足校验并交插件保存。`platformAuth.ts` 的 `LOCAL_CREDENTIAL_PLATFORMS` 包含酷我，`readJarCookies` 经 `httpPlugin.getPlatformCookies` 读回；`fetchPlatformProfile("kuwo")` → `fetchKuwoLocalProfile` 再查本地字段，不请求远程账号资料。占位资料昵称为「凭据已保存（未验证）」、内部占位 ID `kuwo-local-credential`、空头像、非会员，不发送给官网。**本地 success 不等于服务器已确认真实有效、未过期或会员权益有效**；不请求远程是当前明确取舍，实际业务请求失败时需按正常失效流程重新登录。
- **取消、超时、错误**：顶部「取消」或主页面 Back 到无历史→`canceled/user-canceled`；若二级授权层存在，Back 只关最上层并复核/提示，不结束主登录。90 秒无成功→`timeout/login-timeout`；不可用 WebView/主帧错误→`error/webview-unavailable`。若 native 已 success 但读回失败、字段不完整或旧客户端缺读取接口，`platformAuth.ts` 返回 `error/credential-missing` / `unsupported` 等并尝试清理；不会将缺少读回凭据的酷我登录当成功。宽限到期本身不产生错误终态。
- **人机验证与替代**：官网验证码、滑块、短信或扫码只在官方页内自主完成；没有自动处理或代过。无法通过可取消后用 2.3「Cookie 登录」，同样只本地检查并显示“凭据已保存（未验证）”，不请求远程接口验证，不能绕过官网风控，也不能据此保证官网认可或取得新会话。官网 Cookie 改名或页面改版时旧判据会明确拒绝/超时，需要更新 `PlatformLoginConfig` / `PlatformLoginPolicy` / `PlatformLoginScripts` 并真机复测。

## 5. 回调、终态、界面反馈与错误处理

### 5.1 原生→JS 协议与终态

所有新终态由 `finishWithResult` 以 `RESULT_OK` 加 extras 返回：`platformLoginStatus`、`platformLoginReason`、`platformLoginMessage`；仅 success 且原生校验通过有 `cookie`。原因值定义与共享类型 `shared/types/platformLogin.ts`、Kotlin `PlatformLoginFlowPolicy` 对齐。

| `status`      | 典型 `reason` / 是否带 Cookie | 当前触发与界面处理                                                                                                                                                                                                                       |
| ------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `success`     | `completed`；可带且必须非空   | 原生可信官方域凭据通过。插件保存后回 JS；应用本地校验、酷我读回或 QQ/酷狗官方资料确认。Detailed 刷新资料成功才 toast 成功并关闭原弹窗；否则显示错误、保留重试。                                                                          |
| `canceled`    | `user-canceled`；否           | 顶部取消，主页面无弹窗且无历史时 Back，或 Activity 未完成被销毁。原生关闭并回原应用，详情 UI 灰字/中性 toast；不刷新为成功。旧非 `RESULT_OK` 被桥映射此终态。                                                                            |
| `timeout`     | `login-timeout`；否           | 总时限 90,000ms 到期，主 Activity 结束。弹窗/界面给明确重试提示；QQ/酷狗 Detailed 在 timeout/error 显示其他方式提示。                                                                                                                    |
| `error`       | `webview-unavailable`；否     | 主 WebView 初始化失败、顶层网络/HTTP/TLS 错误或渲染进程退出等。提示检查网络、安全连接或重试。弹窗网络/HTTP/SSL/渲染错误仅弹窗级处理，不产生此终态。                                                                                      |
| `error`       | `credential-missing`；否      | 协议允许的凭据缺失原因；新 Activity 不以宽限到期直接发出。可由 `PlatformLoginBridgePolicy.resolve` 对成功缺 cookie/旧返回缺凭据归一，或 `platformAuth.ts` 在 native success 但 cookie 空、本地字段不合法、酷我持久读回失败时返回并清理。 |
| `error`       | `navigation-blocked`；否      | 协议/旧结果保留的安全错误原因。当前新 Activity 对网页导航拦截只用主/弹窗提示，不立刻发出此终态；不要把它和脚本提示混淆。                                                                                                                 |
| `error`       | `bridge-error`；否            | 桥/状态协议异常、旧未知状态、清理旧会话失败、JS 捕获插件异常等。状态消息为脱敏文案；设置卡片与头像弹窗均给出错误提示，旧布尔薄包装只失去区分终态的能力。                                                                                 |
| `unsupported` | `unsupported-platform`；否    | 原生 Activity 读到未知平台规格，或旧客户端/通用桥不支持等路径。提示暂不支持，不能落入旧网易云 Activity 来冒充五平台通用登录。                                                                                                            |

`PlatformLoginBridgePolicy.resolve`：非 `RESULT_OK` 归 `canceled/user-canceled`；success 空 cookie 降 `error/credential-missing`；canceled/timeout/unsupported 强制规范原因；`error` 仅保留四种安全原因，其余或未知状态归 `error/bridge-error`；文案单行压缩、最多 160 字符、空则固定安全文案；任何非成功都剥离 cookie，`toString()` 不输出 cookie。缺少新状态时兼容旧返回：旧非空 cookie→success，旧取消布尔→canceled，其他缺凭据→error/credential-missing。`normalizeNativePlatformLoginResult` 在 JS 中再兼容旧布尔，不覆盖新终态。`platformAuth.failureFromOutcome` 保留原生 `status/reason/message`，并附应用错误码及仅本地诊断的 `detail`；设置卡片与弹窗都用 Detailed 终态优先判断取消、超时与错误，旧布尔薄包装无法区分。

### 5.2 时限与状态节奏

- **总时限 90 秒**：`PlatformLoginFlowPolicy.LOGIN_TIMEOUT_MS=90_000`，从 `onCreate` 进入流程计时，顶部显示剩余秒数；到期由 `loginTimeout` 回传 `timeout/login-timeout` 并清理定时器。用户迟迟未过验证码也会到点，可重试。
- **提取宽限 12 秒**：`CREDENTIAL_GRACE_MS=12_000`；仅在可信 `returning/completed` 后原生尚未取得完整 Cookie 时启动，重复 returning 不重置；到期只取消 pageReturning 文案、恢复倒计时/等待，不终止、不自动报错。原生成功域轮询可独立成功。
- **页面提示非终态**：ready/returning/blocked/error 与导航拦截都不自动结束。只有原生成功、上方取消/Back 规则、总超时、原生不可用错误或应用层归一化失败才形成最终 UI 结果。

### 5.3 应用层保存、确认与成功语义

`openPlatformLogin` 收到 native success 后：非空 cookie → `parsePlatformCookies` → `credentialIssue`；酷我再经 `getPlatformCookies` 读回同样字段并只本地返回成功。旧客户端读回接口不存在时酷我返回 `unsupported` 并提示不支持确认，不当成功；读回抛错返回 storage（界面固定失败并清理）。QQ/酷狗 `verifyPlatformLogin` 调官方资料接口（`fetchPlatformProfile` 在 `platformProfiles.ts` 的 `fetchQQMusicProfile` / `fetchKugouProfile`）最多 6 次、每次间隔 700ms：`answered` 表明接口正常但资料为空→`verifyFailed`，所有尝试均异常→网络错误，均清理目标会话。只有确认资料才返回 `{ ok: true }`。

`PlatformLoginDialog.handleWebLogin` 在等待 Promise 时维持按钮 loading/禁用，完成后用 `requestId` 丢弃关闭/切平台后的迟到结果，防止错误弹窗；成功后 `refreshPlatformAccount`，资料仍为空则显示 `profileUnavailable` 的本地化错误，不关闭为成功。`PlatformAccount.handleLogin` 同样在等待期间禁用重复点击，按请求序号丢弃迟到结果；成功后刷新资料并 toast 成功，若仍无资料则报告失败，卡片保留重试。`PlatformLoginDialog.submitCookie` 与 `PlatformAccount.handleManualCookieSubmit` 都先展示 `setCookieDetailed` 的详细失败，成功取资料后 `setPlatformProfile`、清空临时输入并关闭 Cookie 对话框；资料为空则尝试登出/失效并提示 Cookie 无效。两个界面只导入 `src/utils/platformLoginFeedback.ts` 的 `describePlatformLoginFailure`，由共享映射内部先调用 `sanitizePlatformLoginMessage(feedback.message)` 规整原生说明，再根据 `status`/原因/旧错误码给出阶段、本地化键和脱敏补充文案；弹窗的 `showWebLoginFailure` 与 Cookie 失败分支、账号卡片的 `showLoginFailure` 与 `showCookieFailure` 都走这一入口，不在各自组件内直接调用 sanitizer。`platformAuth.loginMessage` 在适配器边界另做单行化和限长；这些入口都不会把自定义异常原文写进界面。取消时账号界面省略原生补充行，其余失败可显示脱敏说明。应用刷新资料、写入业务账号状态不包含完整 Cookie，也不导航到音乐平台主页。

## 6. 调试日志、脱敏与排障

### 6.1 日志在哪里、看什么

| 层           | 位置/获取方式                                                                                                                                                                                                                                                         | 可观察字段与脱敏边界                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android 原生 | `adb logcat`，标签 `PlatformLogin`（Activity）、`SplayerCookie`（Cookie 罐保存/清理等）。示例：`adb logcat -s PlatformLogin SplayerCookie Capacitor/Console`；Console 标签可能为 `Capacitor/Console` 或 Chromium 标签，先按字段过滤。                                 | 启动 `{id} login started timeoutMs=90000`；结束 `{id} finished status=... reason=...`，`page phase=... mainFrame=...`，`credential grace started ms=12000`；脚本注入 `documentStart {id} supported=... origins=... length=...`、`page bridge native=... relayDeferred=... rules=...`；忽略消息仅 `malformed json` / `bad nonce` / `invalid phase or source mainFrame=...`；错误主要记录 `javaClass.simpleName`、主帧 error code/HTTP 状态、TLS primaryError、renderer didCrash 等。主登录页被拒导航为 `Blocked {id} sub=true | false navigation scheme=... host=...`（`sub=true` 是子帧，通常只记日志；`sub=false`是主帧，可更新主状态/Toast），弹窗为`Blocked {id} popup navigation scheme=... host=...`；三者只含 scheme/host。`SplayerCookie` 保存失败为异常类名，重建/清理异常可能含错误 message，但代码不主动打印 Cookie 值。 |
| 原生桥/策略  | `SplayerHttpPlugin.handlePlatformLoginResult`、`PlatformLoginBridgePolicy.resolve`                                                                                                                                                                                    | 回传对象含 status/reason/message，仅 success 带 cookie；策略 `toString()` 仅 status/reason。不要在调试器/自定义日志展开完整 Promise、Intent extra 或 Cookie 罐。                                                                                                                                                                                                                                                                                                                                                             |
| 渲染层       | 调试构建的网页 Console 或系统 Console 日志。`platformAuth.ts` 的 `console.warn` 包括 `[platform] 登录态探测失败 <异常文字>`、登录态/凭据未通过官方账号接口验证、清理失败；设置账号或弹窗捕获异常时只输出固定标识及 `error.name`（如 `unknown`），不输出原始异常正文。 | 只在本机排障。`platformAuth` 的异常说明可能含请求上下文或服务响应，可能关联账号，不保证可公开；issue 只贴脱敏 UI 文案、平台、原因、阶段和重试结果，不整段复制 Console/logcat。                                                                                                                                                                                                                                                                                                                                               |
| 持久化数据   | 应用私有路径下的 `SharedPreferences("splayer_http")` 键 `cookies`（通常 `/data/user/0/<包名>/shared_prefs/splayer_http.xml`，具体由设备/安装决定）                                                                                                                    | 明文/可还原 JSON，可能含有效凭据，不能上传、截图、复制为 issue 材料，也不应作为普通日志。本文不给读取真实值的命令；排障只看字段是否写入、域名与行为，不在文档公开值。                                                                                                                                                                                                                                                                                                                                                        |

脚本只传阶段/原因与私有 nonce；nonce 不落日志。不要自行加输出 cookie/token 的日志、抓取 WebView 数据库、导出带登录态的页面截图或附真实 HAR。需要复现时记录平台、Android/WebView 版本、步骤、显示的状态/原因及是否可重试即可。

### 6.2 按症状定位

1. **立刻不支持/加载失败**：确认 APK 包含通用 `openPlatformLogin` 桥与规格，不是旧网易云回退；`webview-unavailable` 看主帧网络/TLS/HTTP、WebView 初始化和渲染崩溃字段。不要关闭证书校验。
2. **看到拦截提示但页面没关**：新实现预期是留在主页/授权层继续可试；`Blocked ... scheme/host` 只用于确认目标是否官方。酷狗官方登录页的两个精确腾讯验证码 HTTPS 子帧已经放行；除此之外的第三方 CAPTCHA/授权域不自动放行，应取消并考虑手动 Cookie 或适配评审，不自行放宽任意域名。主登录页被拒子帧只写日志，主状态/Toast 不误报；弹窗拒绝显示在对应授权层。若酷狗授权弹窗内含额外验证码子帧，当前弹窗策略仍只认官方域，应按弹窗可见提示返回，不把它说成已支持。
3. **QQ/酷狗点官网登录无反应或弹层消失**：看 `page phase=... mainFrame=...`。`blocked/navigation-blocked` 是脚本入口提示，`blocked/user-canceled` 是官网弹层关闭提示；先回官方页重试或顶部取消。官网 DOM 改版可能让主题/自动入口失效，但原生凭据仍可在正常官方交互后成功。可见授权层问题只影响该覆盖层时主登录不会被误终止。
4. **一直等待/倒计时到 0**：`timeout/login-timeout` 表明 90 秒内未拿到有效原生凭据；检查是否还在验证码、是否处于非成功官方域且 JS returning 不可用、是否网络慢。酷我没有首屏主题遮罩，初始电脑版官网应直接可见；若页面空白先查桌面 UA、URL、网络和 WebView 加载，不应把正常等待主题作为首页显示前提。用户打开官方弹层后若主题未生效，查 `.header .nav_r .reg_text`、`.reg_login` 或 `.inner` 是否仍匹配；脚本不会自动点击入口，也不会因未发 `ready` 把已可见官网遮罩住。凭据判定仍由原生 CookieManager 完成。
5. **出现“登录已提交，正在获取登录凭证…”后又恢复等待**：这是 12 秒宽限到期，仍可手动继续；若最终超时看官网是否完成验证并返回可复核域、Cookie 字段是否齐全。不要伪造或只填一个字段。若 native 已 success 后出现“未获取到有效的登录凭证”等，则是插件保存/应用读回字段不完整，检查 config 字段与官网是否改名，不宣称成功。
6. **native success 后应用却网络/校验失败**：QQ/酷狗官方资料接口未通过或暂不可用，应用已清理并提示；完成官网登录不等于已通过业务确认。酷我不发该远程校验，只显示本地未验证状态。
7. **无法完成人机验证**：不要反复触发风控；取消后用自己官方会话「Cookie 登录」，并阅读该平台是否需远程确认或仅本地未验证的限制。若软件没有官方挑战可用通道，不提供自动绕过替代。

## 7. 已知限制与当前处理汇总

| 限制/风险                                                                       | 当前处理                                                                                                                                                                                                                                               | 用户边界/后续                                                                        |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| 官网 DOM、iframe、window.open、挑战方式会改版                                   | QQ/酷狗/酷我官方适配只改展示/入口或主题，核心原生 Cookie 判据独立；QQ/酷狗找不到入口给可重试提示，窗口可见可交互；QQ/酷狗/咪咕首帧遮罩可能到 90s 才明确超时；酷我电脑版首屏直接可见，仅官方弹层出现后主题化，选择器失配只影响主题/提示而不新增遮罩门槛 | 留在官方页找新入口、取消重试或等适配更新；不能保证任意新改版/所有 CAPTCHA 域可用     |
| 人机验证不可通过或落到非白名单域                                                | 不绕过、不代答、不短信代收、不自动伪造会话；官方域内或酷狗两个精确受信腾讯验证码 HTTPS 子帧由本人完成，其余非官方域拦下并提示                                                                                                                          | 用官网其他合法方式或取消后手动 Cookie 回退；无保证成功的新会话，不能将白名单限制隐去 |
| QQ/酷狗主题或自动入口、酷我主题脚本可能失效                                     | QQ/酷狗找不到入口给可重试提示；酷我不自动点击入口，首页先行显示，主题选择器失配时也不会新增首屏遮罩或由主题 CSS 隐藏关闭/返回/忘记密码/注册等有功能控件；均不代过协议、不误判成功，原生复核仍决定成功且不跳主页                                        | 可手动操作官网；开发需按最新官网 DOM 重新真机验证适配                                |
| 页面阶段误报或恶意伪造                                                          | 每会话随机 nonce、常量时间比较、受信 origin、严格 phase/reason；阶段不直接产生终态，凭据只来自 CookieManager 且原生校验                                                                                                                                | 不能仅靠显示“已提交/成功页”当成功；日志不含 nonce/cookie                             |
| 关弹层被误当取消或误判成功                                                      | 二级授权层关闭、官网弹层关闭都先复核原生凭据；失败仅提示并保留主页/重试；只有顶部取消/无历史 Back/Activity 销毁等明确取消                                                                                                                              | 看见倒计时仍在说明流程未结束，可尝试其他官方方式或顶部取消                           |
| 12 秒宽限到期或 90 秒总时限                                                     | 宽限仅撤销提取提示，不报错卡死；继续轮询到总超时；总超时明确回应用                                                                                                                                                                                     | 验证耗时较长会 timeout，重新进入并准备网络/验证；不延长为无限                        |
| 酷我仅本地验证，可能过期却仍字段齐全                                            | `LOCAL_CREDENTIAL_PLATFORMS` 只本地罐；占位昵称「凭据已保存（未验证）」，无真实资料/会员断言；成功域限制与超时明确                                                                                                                                     | 在线请求若拒绝则重新登录；不要以本地 success 推断官方授权仍有效                      |
| QQ/酷狗 native success 后官方资料接口不通过                                     | 6×700ms 重试，明确未登录/全部异常均清理并反馈；仅在确认时最终成功                                                                                                                                                                                      | 检查网络/账号风控或使用自己有效官方会话手动 Cookie，后者仍同校验                     |
| JS 看不到 HttpOnly 或成功页没有 DOM 标记                                        | 原生 CookieManager 独立轮询，不依赖 JS Cookie 值；可读 returning 只是提前复核提示；非成功域且无可信提示的限制见分平台                                                                                                                                  | 正常走官网返回流程；失败按具体终态排障，不以页面文字当成功                           |
| 授权层最多 4 个/嵌套很复杂                                                      | 保留可见窗口与 opener，超限明确 Toast 要求关闭；退出 Activity 清理所有弹窗/WebView；渲染出错只回收对应窗口                                                                                                                                             | 按提示返回关闭旧授权层，再重新打开官网登录                                           |
| 手动 Cookie 敏感、可能过期/无效、含真实凭据                                     | 仅用户本机输入；不记录值、不进文档/测试；酷我本地确认，QQ/酷狗远程确认；失败提示并保留可更正；成功清除临时输入                                                                                                                                         | 不提交他人/真实 token/cookie 给文档、日志或测试；失败不伪造字段、不上传抓包          |
| 原生持久罐是明文 SharedPreferences 且统一 root/baseDomain、未保 Secure/HttpOnly | 依赖应用私有目录与设备保护，提供清理/读回；文档/日志不输出实际值；不宣称加密或安全擦除                                                                                                                                                                 | 不 root、不备份/导出数据、不分享应用数据；更强静态保护需后续加密迁移设计             |
| 无三平台真机在线 E2E                                                            | 目前证据只是源码与 JVM/Vitest/类型检查/文档自检；保留未实测声明                                                                                                                                                                                        | 真机验收按 8.3 逐项记录，不以单元测试代替                                            |

## 8. 实现核对、验证范围与验收清单

### 8.1 关键源码与函数索引

- **共享协议/桥**：`shared/types/platformLogin.ts`（状态、原因、native 结果、`normalizeNativePlatformLoginResult`）；`src/platform/android/plugins/http.ts`（`openPlatformLogin`、`getPlatformCookies`、`clearPlatformSession` 等 Capacitor 调用类型）；`SplayerHttpPlugin.kt`（`openPlatformLogin`、`handlePlatformLoginResult`、`savePlatformCookies`、`getPlatformCookies`、`PersistentCookieJar`）。
- **应用适配/校验**：`src/apis/login/platform.ts`（`getPlatformAccountAdapter`、Detailed/legacy 接口）；`src/apis/login/android.ts`（`androidPlatformAccountAdapters`、`openAndroidWebLoginDetailed`、`setAndroidCookieDetailed`）；`src/platform/android/online/index.ts`；`platformAuth.ts`（`clearPlatformSession`、`openPlatformLogin`、`setPlatformCookie`、`credentialIssue`、`verifyPlatformLogin`、`failureFromOutcome`）；`platformProfiles.ts`（`fetchPlatformProfile`、`fetchKuwoLocalProfile`、`fetchQQMusicProfile`、`fetchKugouProfile`）。
- **原生策略/页面**：`PlatformLoginConfig.kt`（固定 URL/域/Cookie 根、桌面 UA、`trustedFrameHosts`）；`PlatformLoginPolicy.kt`（`hasCredential`）；`PlatformLoginWebPolicy.kt`（来源/成功域/视口/酷狗回传页、`allowedOriginRules`、`isAllowedEmbeddedUrl`、`isBlockingMainNavigation`）；`PlatformLoginFlowPolicy.kt`（时限、nonce 相关消息白名单与文案）；`PlatformLoginBridgePolicy.kt`（`resolve` 与凭据剥离）；`PlatformLoginScripts.kt`（`documentStartScript`、`forPlatform`、`statusScript`、平台主题/回传提示、`KUWO`）；`PlatformLoginActivity.kt`（`allowNavigation`、`allowPopupNavigation`、`installPageMessageBridge`、`FallbackPageBridge`、`buildRelayScript`、`handlePageMessage`、可见弹窗、Cookie 轮询与终态）；`plugins/SplayerHttpPlugin.kt`。
- **UI**：`src/components/settings/custom/CurrentPlatformAccount.vue`、`PlatformAccount.vue`、`src/components/layout/NavUser.vue`、`src/components/modals/PlatformLoginDialog.vue`、`src/platform/online/accountSync.ts`、`src/utils/platformLoginFeedback.ts`（`describePlatformLoginFailure`、`sanitizePlatformLoginMessage`）；`platformAuth.ts` 的 `loginMessage` 在适配器边界规整原生说明。Android 不选桌面 `src/apis/login/qqmusic.ts`、`src/apis/login/kugou.ts` 扫码适配；不要据桌面二维码代码推断 Android 有微信扫码替代。酷我占位资料进入本应用账号状态展示，不会发送给官网。

### 8.2 验证范围与文档测试

- 原生实现汇报：最终 `gradlew :app:testDebugUnitTest --offline`（2026-12-19 19:15 左右复跑）BUILD SUCCESSFUL，14 suites / 110 tests / 0 failures / 0 errors。覆盖终态/原因、90s/12s 时序、来源和事件校验、nonce/可见弹窗/导航、平台脚本文本与桥结果等；最终断言包括 `requiresThemeCover(kuwo)=false`、`usesDesktopPhoneLayout(kuwo)=true`、KUWO v4 顶层入口/弹层主题标记与来源，以及酷狗风控仅放行两个精确 HTTPS 子帧（拒绝伪造子域、HTTP、酷我与主帧）。其中旧 relay 用 JVM 的 top 与酷狗官方子帧 VM 场景验证；页面脚本 VM 检查首次捕获后伪造消息、改 `JSON.stringify`、替换/后建 bridge 均不泄露 nonce、不增加消息。实现方另报告用匿名 CDP 在 390×760 检查：电脑版官网首屏官方 `.header .nav_r .reg_text` 入口可见，点击后出现官方 `.platforms` 四种登录方式，协议原生 label 点击可勾选，再点官方酷我账号入口切到账号表单，顶部 tab、三输入框、验证码图、忘记密码、注册及其他官方登录图标可见，关闭图标可卸载弹层且入口仍在；未输入真实账号、未提交真实登录、未测试忘记密码/注册的外部流程。CDP 与 JVM 均不是 Android 真机或生产账号验收；原生真机、腾讯/酷狗/酷我等官方资料接口、真实账号在线登录、人机验证和浏览器自动化无法覆盖的行为均未由这些测试实测。
- Android 真机复核更正了仅桌面 CDP 的视口结论：桌面 CDP 的 390px 模拟没有暴露官方内部布局视口 `1000px` 与 WebView 可见 `393px` 的差异。修复后重新安装真实 x86_64 debug 包，冷启动酷我官方页，无首帧遮罩，顶部原有 `登录/注册` 在 `393×718` 可见区域内的 `x=285..379`，整页不再左空右裁；由用户点击官方入口后，奶油黄主题的四种登录方式、协议勾选、关闭控件完整可见。实测须由用户先勾选官网协议，再点击带 `.icon4` 的官方酷我账号入口，才由官网自己的 `kuwoLogin()` 切到账户表单；主题不代勾、不自动提交。真机截图中的账号页 `帐号登录/快捷登录`、用户名/邮箱/手机号、密码/忘记密码、图形验证码、自动登录、注册帐号、黄色登录按钮及其它账户图标均完整在屏、可读，无横向裁切或重叠；未输入真实账号、未提交真实登录、未完成图形验证码、未验证实际登录成功或凭据。真机证据保存于 `deliverables/1.2.3/debug/kuwo-real-final/`；这仍是匿名界面验收，不代表生产账号登录已通过。
- 前端有 `platformAuth`、Android 登录适配、`PlatformLoginDialog` / `PlatformAccount` 相关 Vitest 和类型检查，最终通过数以交付汇报为准；它们不是在线账号 E2E。
- `docs/platform-login-api-1.2.3.spec.ts` 自检仅读取本文和源码类型/文本：核对标题、分平台必需章节、关键调用链/字段、真实存在的源路径、固定 URL/常量、脱敏反例，不调用任何在线接口、不包含真实凭据夹具。测试通过不等于已在线验证官网。

### 8.3 真机/模拟器验收建议（尚未执行）

1. 全新安装/无旧会话，从设置与头像两个入口分别打开三平台，看 DEV logcat 的 `login started`、`documentStart`、`page bridge`、`page phase`；确认目标官方 URL 和白名单提示，日志无 Cookie/完整查询串。分别验证设置卡片与头像弹窗都能显示取消、超时、错误、脱敏原生说明与重试，不再按“设置卡片只有布尔值”验收。
2. QQ：官方登录框/可见二级授权层自行完成一种官网允许的方式；确认没有额外跳到主页，原生校验后回原弹窗显示登录中再成功；取消、关闭授权层/官网弹层、90s 超时分别符合 4.1；如遇 CAPTCHA，记录是否官方白名单域、是否可操作，不将其写成已实测通过；不可用时按 2.3 本地手动回退验证字段与失败提示。
3. 酷狗：确认官方入口/主题、登录完成或 regok iframe 回传提示后仍由原生凭据和远程资料决定；关闭官网弹层和二级层只提示可重试，不自动成功；成功回原应用、不改主页；检查官方登录页内嵌的 `turing.captcha.qcloud.com`、`turing.captcha.gtimg.com` HTTPS 子帧已能显示，其他第三方、主帧及弹窗内非官方资源仍被拒，用户自行完成验证、失败按 2.3 回退；实测官方资料对 Cookie 的确认行为。
4. 酷我：确认桌面 UA 打开的电脑版官网首屏直接可见、可操作，没有 `alpha=0` 或不透明首帧遮罩等待主题；由用户自行点击官网原有账号入口、同意协议并操作官方账号/短信/验证码控件，确认主题不创建替代入口、不自动点击、不自动填写、不代勾协议、不代提交且 Cookie 只由官网与原生保存。打开官方弹层后确认 `.reg_login`／`.inner` 主题生效、`ready` 仅完成换肤提示；关闭/返回、忘记密码、注册等有功能官方控件可见且可点击，错误提示未被主题样式盖住。等待原生轮询或可信 returning 复核成功，资料占位为「凭据已保存（未验证）」；可读/HttpOnly 不同情况下确认成功域轮询，缺字段或 12 秒提取提示宽限结束不卡死，取消及 90 秒总时限可见、回到原入口不残留加载。再以官网改版/选择器不匹配场景确认首页仍显示、原生 Cookie 判据不被主题阻断，并记录实际主题失效而非保证官网布局。
5. 逐项验证弹窗 count=4 上限、主帧及普通子帧外域拦截、酷狗两个精确验证码子帧放行和其余第三方拒绝、主帧断网/TLS/HTTP、弹窗错误只影响弹窗、冷启动/关应用清理；确认没有未说明的自动填写、验证码绕过、凭据外发或真实 token 出现在文档/日志/测试。只有记录真实设备与结果后，才能把上述建议改为“已实测通过”。

## 9. 1.2.3 官方在线能力接入矩阵/接口实测与限制

### 9.1 证据口径

- 本章记录 Android 官方在线适配器，不是上文的网页登录复验，也不表示网页授权可替代这些匿名接口的账号权益。
- **公开**指最终能力表允许未登录调用；不等于每首歌曲、每个地区、每种音质都可用。**需登录**指最终能力表要求 `authenticated`，无真实登录态时由路由返回登录门控。
- **匿名 live** 指实际调用本文所列适配器模块或等价请求，使用官方公开入口完成网络复核；全程未输入真实账号、Cookie、token 或会员凭据。live 抽样结论不是永久 SLA，临时媒体直链、签名和响应字段不固化进文档或测试夹具。
- **仅单测**指仅有 mock、fixture 或归一化测试，没有真实登录账号的网络证据。**既有** 指原有接入未在本轮重新做同等范围的实网复核。**unsupported** 指没有受支持的实现或入口明确拒绝，绝不静默回退到其他平台、伪造空成功或把其他相似数据冒充请求的数据。
- 下表是最终路由能力。推荐场景和账号范围另受 9.3 的矩阵限制；普通 `recommend` 或 `user` 被登记，不等于任意场景或任意账号字段均开放。

### 9.2 最终功能矩阵

网易云保持原有普通能力与推荐、账号登录要求，不是本轮新增匿名实测对象。以下为 QQ、酷狗、酷我、咪咕的最终结果：

| 能力                   | QQ 音乐                              | 酷狗音乐                           | 酷我音乐                           | 咪咕音乐                                 |
| ---------------------- | ------------------------------------ | ---------------------------------- | ---------------------------------- | ---------------------------------------- |
| 搜索（search）         | 公开 · 单曲匿名 live；其他分类单测   | 公开 · 单曲匿名 live；其他分类单测 | 公开 · 匿名 live                   | 公开 · 匿名 live                         |
| 播放地址（songUrl）    | 公开 · 免费样本匿名 live；付费受限   | 公开 · 免费样本匿名 live；付费受限 | 公开 · 匿名免费样本 live；会员未测 | 公开 · 基础音质匿名 live；不宣称无损     |
| 歌曲详情（songDetail） | 公开 · 匿名 live                     | 公开 · 匿名 live                   | 公开 · 匿名 live                   | 公开 · 匿名 live                         |
| 歌词（lyrics）         | 公开 · 匿名 live                     | 公开 · 匿名 live                   | 公开 · 匿名 live                   | 公开 · 匿名 live                         |
| 评论（comments）       | 公开 · 热评匿名 live；新评论分支单测 | 公开 · 热评列表匿名 live           | 公开 · 全部/热评匿名 live          | 公开 · 匿名 live                         |
| 封面（cover）          | 公开 · 匿名 live（官方 URL 派生）    | 公开 · 匿名 live（元数据派生）     | 公开 · 匿名 live                   | 公开 · 匿名 live（元数据派生）           |
| 专辑（album）          | 公开 · 匿名 live                     | 公开 · 匿名 live                   | 公开 · 匿名 live                   | 公开 · 匿名 live                         |
| 歌手（artist）         | 公开 · 匿名 live                     | 公开 · 匿名 live                   | 公开 · 匿名 live                   | 公开 · 匿名 live                         |
| 歌单（playlist）       | 公开 · 匿名 live                     | 公开 · 匿名 live                   | 公开 · 匿名 live                   | 公开 · 匿名 live                         |
| 推荐（recommend）      | — · 显式 unsupported（501）          | 需登录 · 仅单测（未 live）         | 公开 · 仅 home 匿名 live           | 公开 · home、daily、personalFm 匿名 live |
| 用户（user）           | — · 未开放；登录与会员仅单测         | 需登录 · 仅单测；账号路由未开放    | — · 显式 501 unsupported           | — · 未接入                               |

这里的“付费受限”是功能边界，不是可播承诺：QQ 和酷狗的匿名取址只对免费样本取得完整地址；咪咕只把匿名取得的实际基础档作为成功结果，不能宣传成高品质会员播放。

### 9.3 推荐场景与账号范围门控

`src/platform/android/online/routing/capabilities.ts` 的 `OFFICIAL_FEATURE_ACCESS`、`OFFICIAL_RECOMMEND_ACCESS`、`OFFICIAL_USER_ACCESS` 是三层门控。`src/platform/android/online/routing/planner.ts` 中的 `createOnlineRoutingPlan` 按所选平台读取能力：推荐必须提供已登记的 `recommendScene`，账号请求必须提供已登记的 `userScope`；缺失或未登记时返回 `hidden` 且 `attempts` 为空，不改投其他平台。这里的推荐/账号路由不使用插件兜底；播放阶段对实际就绪 `musicUrl` 能力的回退见 9.9，二者不是同一条路由。

| 场景或范围                                   | QQ 音乐 | 酷狗音乐                    | 酷我音乐                     | 咪咕音乐                                           |
| -------------------------------------------- | ------- | --------------------------- | ---------------------------- | -------------------------------------------------- |
| `home` 首页发现                              | —       | —                           | 公开 · 官方首页歌单匿名 live | 公开 · 官方推荐歌单匿名 live                       |
| `daily` 每日推荐                             | —       | 需登录 · 仅单测             | — · 未实现，显式 501         | 公开 · 匿名公共 feed（TODAY_RECOMMEND）            |
| `personalFm` 私人 FM                         | —       | 需登录 · 仅单测且标记实验性 | — · 未实现，显式 501         | 公开 · 匿名固定 5 首（PRIVATE_FM），不是账号个性化 |
| `heart` 心动模式                             | —       | —                           | — · 未实现，显式 501         | — · 未纳入最终矩阵，界面不开放                     |
| `listen` 畅听模式                            | —       | —                           | — · 未实现，显式 501         | — · 新匿名入口拒绝；旧入口需登录且未 live          |
| `user`：`profile`、`likedSongs`、`favorites` | —       | —                           | —                            | —                                                  |

- `src/platform/android/online/availability.ts` 中 `personalFm`、`dailyRecommend`、`heartMode`、`likedSongs`、`favorites`、`homeDiscover` 都只查询上述路由。最终可用性由能力矩阵驱动，不再对咪咕匿名推荐额外强制登录；因此咪咕 `homeDiscover`、`dailyRecommend`、`personalFm` 在无账号时可返回 `available`，但只是公开推荐，不读取或声称拥有个人账号画像。
- 酷狗 `recommend` 的两个场景为 `authenticated`，最终 `OFFICIAL_USER_ACCESS.kugou` 为空；即使存在低层 `user` 模块，也不能据功能项把它当作已开放的账号页面。
- 对不支持的调用，路由层可以直接隐藏入口；绕过界面直接调用适配器时也必须得到错误。QQ `qqRecommend` 恒抛带 `unsupported: true`、阶段 501 的 `PlatformRequestError`；酷我非 `home` 推荐与两个用户接口、咪咕未知推荐场景返回明确 501。不能把错误包装成 `code: 200`、空数据或另一个平台的推荐。
- 以下平台小节中的“成功”均指对应公开样本的规范化结果；空结果、需要登录、资源不存在或受限都走明确的失败/降级分支，不表示账号权益已验证。

### 9.4 QQ 音乐

公共传输位于 `src/platform/android/online/qqmusic/config.ts`、`src/platform/android/online/qqmusic/request.ts`。`qmPost`、`qmRequest` 以 `https://u.y.qq.com/cgi-bin/musicu.fcg` 为主入口，默认匿名 `comm`；签名搜索使用 `https://u.y.qq.com/cgi-bin/musics.fcg` 的签名查询与 `qmRequest` 的签名参数，请求带 `Referer: https://y.qq.com/`。只有明确 `auth: true` 的分支才从原生持久会话读取已有会话信息。模块映射在 `src/platform/android/online/qqmusic/api.ts`，本轮模块报告为 4 个测试文件、31 项通过。

- **搜索 `qqSearch`**：经 `qmRequest` 签名调用 `music.search.SearchCgiService / DoSearchForQQMusicLite`，type 0 为单曲、8 为专辑、9 为歌手、2 为歌单。单曲为匿名 live；其他分类只有单测，不能写成全部搜索类型均实网通过。缺关键词或不支持的类型明确返回业务 400，业务码非 0 抛错。
- **歌曲详情 `qqSongInfo`**：`music.pf_song_detail_svr / get_song_detail_yqq`，按 `songmid` 取 track 并规范化；匿名 live 覆盖完整歌曲详情。缺标识返回 400，官方无 `track_info` 返回 404，响应无法对应歌曲时失败，不用空对象冒充成功。
- **歌词 `qqLyric`**：`music.musichallSong.PlayLyricInfo / GetPlayLyricInfo`，使用官方返回的 LRC、加密 QRC 及所需歌曲元信息，解密后归一为歌词。匿名 live 验证 LRC/QRC；`trans` 翻译、`roma` 音译只有单测，不宣称已逐项 live。无效数字 id、空歌词和解密失败分别明确报错。
- **评论 `qqComment`**：`music.globalComment.CommentRead / GetHotCommentList` 为热评；type 为 `new` 时走 `GetNewCommentList`，只有单测。业务标识为歌曲评论类型与数字歌曲 id；匿名热评有 live，返回分页、总数和下一页游标。没有验证发布、点赞、回复等写操作，也不把热评当全量评论。
- **封面 `qqCover`**：`src/platform/android/online/qqmusic/endpoints/cover.ts` 从官方专辑或歌手 MID 派生 `https://y.gtimg.cn/music/photo_new/` 的封面 URL，分别归一专辑/歌手封面与 300/800 尺寸；不是独立图片搜索接口。匿名 live 核对派生 URL，MID 缺失返回 400。
- **专辑 `qqAlbum`**：`music.musichallAlbum.AlbumSongList / GetAlbumSongList`，以专辑 MID 获取官方歌曲列表；匿名 live 返回完整样本。实现上限为单次 999 首，规范结果重点为专辑 MID、曲目和总数，展示名称/年份/封面可由曲目派生；缺失列表或总数按官方响应失败，不编造完整元数据。
- **歌手 `qqArtist`**：`GetSingerSongList` 取歌曲，另并行请求 `music.web_singer_info_svr / get_singer_album` 取专辑。匿名 live 核对歌曲、分页与专辑结果；默认只请求当前页（歌曲 50、专辑最多 200），不是无条件拉取全库。任一必需分支缺失按上游失败处理。
- **歌单 `qqSongList`（`playlist`）**：`https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg` 的官方歌单信息入口，取歌单、创建者、简介、封面及全部歌曲。匿名 live 歌单为 99 首；修复了原始付费字段 `payalbum/payplay` 的读取，实际得到 87 首 fee1、12 首 fee4，不再误判为全部免费。一次返回全部，不将 QQ 无分页响应当作无限歌曲支持。
- **播放地址 `qqSongUrl`**：匿名 `qmPost` 调 `music.vkey.GetVkey / UrlGetVkey`，按候选文件标识取首条有效官方地址；没有 vkey 或地址即失败。免费匿名样本请求较高档时，官方实际降为 SQ/MP3，规范化如实保留 `isFallback: true`，`available` 才为 true；匿名付费样本所有候选地址为空，规范化以账号/版权受限的 403 结束，`url` 为空且不可播。`isTrial: false` 表示当前实现不提供试听直链，不能反写成支持试听；付费/会员账号能否取高档音质未 live。
- **推荐 `qqRecommend`**：`api.ts` 能查到该函数是为了显式封口，不是支持推荐。任何 `home/daily/personalFm/heart/listen` 场景都返回 `unsupported` 的 501，且不访问网络；最终 `OFFICIAL_RECOMMEND_ACCESS.qqmusic` 为空，界面不提供入口。
- **用户 `qqUserDetail`**：低层存在已注册函数，但最终功能矩阵不包含 `user`，账号范围为空。匿名分支实测官方业务码 301、`loggedIn: false`，只能算“明确未登录”；资料与会员解析仅单测，本轮没有真实账号与会员 live，不展示可用的会员数据。
- **补充窄入口**：`qqLeaderboard` 与 `qqMatch` 已注册并有匿名 live，分别服务榜单及“搜索首条后取歌词”；它们不是上述通用能力表的替代品，也不意味着榜单里的付费歌曲可播放。

### 9.5 酷狗音乐

公共传输位于 `src/platform/android/online/kugou/request.ts`。`kgGatewayRequest` 以 `https://gateway.kugou.com` 为网关，对查询、JSON 和既定设备/版本/时间字段生成 Android 请求签名，并按接口配置 `x-router`；`kgRequest` 提供不需签名的公开请求，传输超时为 20 秒。模块映射为 `callKugou`，本轮 5 个测试文件、70 项通过。匿名 live 不携带真实会话；任何缺字段或上游失败均按业务码抛出。

- **搜索 `kgSearch`**：单曲以 `https://mobilecdn.kugou.com/api/v3/search/song` 为主，必要时回退 `https://songsearch.kugou.com/song_search_v2`，只有一个关键词来源，不存在其他平台兜底；匿名 live 单曲。专辑、歌手、歌单分别走签名网关的 `/v1/search/album`、`/v1/search/author`、`/v1/search/special`，仅单测，不宣称这些分类实网通过。空关键词为 400 且不发请求。
- **歌曲详情 `kgSongInfo`**：官方 `https://m.kugou.com/app/i/getSongInfo.php` 的播放信息入口按 hash 取详情，匿名 live。上游不返回专辑名时保留空专辑，不猜标题；音频 hash、歌手、封面、时长等缺失的必需字段按约定失败。缺 hash 为 400，无歌曲名是 404。
- **歌词 `kgLyric`**：`https://lyrics.kugou.com/search` 搜索候选，再以官方返回的标识向 `https://lyrics.kugou.com/download` 取 LRC 或 KRC；公开客户端头不是用户账号。匿名 live 实际取得并解码逐字 KRC，同时支持 LRC。无候选、空歌词、未知格式和上游异常明确失败，缺 hash 不误报 200 成功。
- **评论 `kgComment`**：签名 POST 网关 `/mcomment/v1/cmtlist`，按歌曲标识与页参数取精彩评论。匿名 live 仅限于热评列表；未验证全量普通评论分页、楼中楼、回复、点赞或发布，不能把此接口写成完整评论系统。
- **封面**：没有单独 `/cover` 模块；`kgSongInfo`、专辑、歌单、歌手等官方响应中的图片由 `fillCover` 与规范化层转成 HTTPS，并派生 300 缩略和 480 原图。live 证据来自这些元数据及 URL，不宣称独立按歌曲 ID 搜图。
- **专辑 `kgAlbum`**：签名 `/kmr/v2/albums` 取专辑，再以 `/v1/album_audio/lite` 分页取曲目，名称解析走官方 `/v1/search/album`；匿名 live 数字专辑样本返回 12 首及完整基本信息。分页失败整体报错，不把前半截当完整专辑；缺 id 为 400，查无资源报错。
- **歌手 `kgArtist`**：`/kmr/v3/author` 取资料，`https://openapi.kugou.com/kmr/v1/audio_group/author` 取歌曲，`/kmr/v1/author/albums` 取专辑，名称解析走 `/v1/search/author`。匿名 live 用数字歌手 id 得到歌曲与专辑分页；分页任一失败抛错，不用空数组掩盖上游失败。
- **歌单 `kgPlaylist`**：先用 `https://mobilecdn.kugou.com/api/v3/special/info` 取歌单映射，再签名 GET `/pubsongs/v2/get_other_list_file_nofilt` 分页取全部曲目。匿名 live 公开歌单有歌曲、封面、创建者及简介；未返回播放量就不展示推测数字。私有或高权限收藏歌单若被官方拒绝，按失败反馈，不绕权限。
- **播放地址 `kgSongUrl`**：`https://gateway.kugou.com/v5/url`（路由至 `trackercdn.kugou.com`）按请求音质逐档降级。匿名 live 免费曲取得完整 MP3 地址与成功状态；付费样本只给出受限片段信息而无可播地址，规范化返回通用失败，不把受限片段冒充完整歌曲。成功区分品质、降级与实验性试听标记；不保证付费/会员试听，真实账号权益未 live。
- **推荐 `kgRecommend` / `kgEverydayRecommend` / `kgPersonalRecommend`**：只登记 `daily` 与 `personalFm`。每日推荐签名 POST `/everyday_song_recommend`（`x-router: everydayrec.service.kugou.com`）；私人 FM 签名 POST `/v2/personal_recommend`（`x-router: persnfm.service.kugou.com`），响应固定带 `experimental: true`，只做单次 `login/play` 调用，不维护完整播放状态机。两者均需原生持久会话，缺会话明确报“请先登录酷狗账号”，没有真实登录账号时只有单测与规范化证据，不能宣称已取得真实个性化推荐。未知场景明确 unsupported。
- **用户 `kgUser`**：资料入口为签名 `/v3/get_my_info`（`x-router: usercenter.kugou.com`），会员信息入口为 `https://kugouvip.kugou.com/v1/get_union_vip`；两者都要求已有会话。无会话时明确返回未登录状态，不请求并伪装资料成功；资料与会员只有 mock 单测，最终账号范围为空，界面不开放。

### 9.6 酷我音乐

匿名适配位于 `src/platform/android/online/kuwo/`，传输入口为 `webGet`、`webPost` 及搜索/歌曲地址入口。普通网页 API 使用 `https://wapi.kuwo.cn`，先访问 `https://www.kuwo.cn/` 引导获取官方匿名会话，再派生本次请求所需签名材料；引导值只在进程内短期使用，不写磁盘、不写日志。这是匿名公开访问，不是上文的登录 Cookie 保存，也不验证会员。模块映射为 `callKuwo`，本轮 `web.spec.ts` 6 项通过。

- **搜索 `kwSearch`**：`https://search.kuwo.cn/r.s` GET，使用固定的公开客户端参数及页码、行数，返回 JSON 后归一为歌曲；匿名 live。另有 `kwSearchAlbum`、`kwSearchArtist`、`kwSearchPlaylist` 走网页 API，不把它们混同为公开搜索主入口的实网证明；空关键词明确 400。
- **歌曲详情 `kwSongDetail`、`kwSongDetails`**：经匿名 `webGet("/api/www/music/musicInfo")` 取单曲和批量详情，接受并提取官方混合 rid；匿名 live。缺 rid、非成功业务码或可用歌曲为空均明确失败，不用占位曲目代替。
- **歌词 `kwLyric`**：`https://www.kuwo.cn/openapi/v1/www/lyric/getlyric`，以音乐 id 取官方歌词文本并解析；匿名 live。无歌词、未取得可用歌词内容和上游错误区分处理，不把“响应 200”直接当作有歌词。
- **评论 `kwComments`、`kwHotComments`**：`https://comment.kuwo.cn/com.s`，分别以 `type=get_comment`、`type=get_rec_comment` 取全部或热评，带必要歌单/音乐标识和官方来源头；匿名 live。只覆盖列表读取，不宣称回复、点赞或写评论。
- **封面 `kwCover`**：由 `kwSongDetail` 对应的官方歌曲元数据取封面并归一尺寸，匿名 live。它是详情数据派生，不是独立第三方搜图；无封面或详情失败明确处理。
- **专辑 `kwAlbumInfo`**：匿名 `webGet("/api/www/album/albumInfo")`，以官方专辑 id 获取专辑及曲目；匿名 live，与歌曲字段一样处理混合 id。
- **歌手 `kwArtistInfo`、`kwArtistSongs`、`kwArtistAlbums`**：分别经 `/api/www/artist/artist`、`artistMusic`、`artistAlbum` 读取资料、歌曲、专辑；匿名 live。另有 `artistInfo`、`artistList` 等列表入口，不把列表数据当作完整详情。
- **歌单 `kwPlaylistInfo`、`kwPlaylistTags`、`kwPlaylistByTag`、`kwPlaylistNew`、`kwPlaylistHome`**：官方网页 API 的 `/api/www/playlist/playListInfo`、`getTagList`、`getTagPlayList`、`getRcmPlayList`、`/api/www/rcm/index/playlist`；匿名 live。`new` 只表示官方最新歌单，不能冒充每日推荐；首页/分类歌单也不等于登录用户收藏。
- **播放地址 `kwSongUrl`**：`https://antiserver.kuwo.cn/anti.s` 的官方转换入口，以官方音乐 rid 请求 MP3。匿名免费样本实际取得官方临时地址，随后用同一地址的 Range 请求得到 HTTP 206、`audio/mpeg` 与正确字节段，确认不是只返回字符串；临时地址不写入文档。无官方地址时规范化为“无地址”的受限结果，不把文本响应当可播。会员与付费权益未验证。
- **推荐 `kwRecommend`**：只接受 `{ scene: "home" }`，匿名 `webGet("/api/www/rcm/index/playlist")` 返回官方首页原始歌单卡片，规范结果为 `{ code: 200, playlists }`；匿名 live。`daily`、`personalFm`、`heart`、`listen` 等分支直接以业务 501 报未实现，不能调用 `latest/new` 歌单冒充每日推荐。最终场景表只有 `home: public`。补充榜单 `kwBangMenu`、`kwBangSongs` 也有公开适配与 live，但不是每日推荐或个性化 FM。
- **用户 `kwUserProfile`、`kwUserLikes`**：低层保留 501 的显式 unsupported，分别说明匿名接口不支持资料与喜欢列表；最终能力表没有 `user`，不保存或假称有真实登录用户资料。匿名 cookie 引导只用于公开请求签名，不是已登录账号。

### 9.7 咪咕音乐

公共适配位于 `src/platform/android/online/migu/`。`mgPublicGet` 及资源归一化函数位于 `src/platform/android/online/migu/endpoints/resources.ts`，要求官方业务码为 `000000`；码值不符、缺少必需资源 id 或列表结构不支持时抛出明确错误。资源主机为 `https://app.c.nf.migu.cn`、网页资料主机 `https://app.u.nf.migu.cn`、评论主机 `https://u.musicapp.migu.cn`、资产主机 `https://d.musicapp.migu.cn`。默认移动端请求头为公开客户端信息，不使用真实账号。本轮模块报告为 4 个测试文件、42 项通过。

- **搜索 `mgSearch`**：`https://jadeite.migu.cn/music_search/v3/search/searchAll`，带官方要求的匿名请求标识与查询签名；匿名 live 返回 HTTP 200 与业务码 `000000`，再归一为歌曲。缺关键词明确 400，不把上游业务失败当空搜索。
- **歌曲详情 `mgSongDetail`**：`https://app.c.nf.migu.cn/MIGUM3.0/resource/song/by-songids/v2.0`（songId）或 `by-contentids/v2.0`（18 位 contentId）；匿名 live，按可用官方标识取详情并保留统一歌曲字段，不要求登录才能读公开元数据。
- **播放地址 `mgSongUrl`**：`https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/sub/listenSong.do`，使用歌曲、版权与基础音质参数，匿名公开播放入口并跟随官方重定向。live 样本实际取得基础档 MP3；规范化保留地址、格式及降级标志，不宣称匿名可取得 HQ/FLAC。缺参数 400，官方返回非成功/无有效地址或会员受限时明确失败，不用空 URL 伪报成功。
- **歌词 `mgLyric`**：先从官方歌曲元数据读取歌词链接，再按实际返回取普通或逐字歌词；匿名 live。它是元数据后续请求，不独立猜测歌词地址，也不因本平台匿名可取就推断需会员的歌词可用。
- **评论 `mgComment`**：`https://u.musicapp.migu.cn/MIGUM3.0/user/comment/stack/v1.0`，资源类型为歌曲（`resourceType=2`），以歌曲 contentId/资源标识分页取评论。匿名 live HTTP 200/business `000000`，返回总数和是否还有下一页；缺有效资源标识拒绝，不把默认占位评论当成功。未验证发评或账号私有评论。
- **封面 `mgCover`**：仅从官方专辑、歌手、歌曲元数据提取封面并归一到缩略/原图字段，匿名 live；没有独立按名字搜图的公共入口，缺资源 id 明确拒绝，不编造图片地址。
- **专辑 `mgAlbum`、`mgAlbumSongs`**：`https://app.c.nf.migu.cn/resource/album/v2.0` 取专辑，`/MIGUM3.0/resource/album/song/v2.0` 按官方专辑 id 分页取曲；匿名 live。响应缺失必要标识或业务失败即抛出，不以部分专辑当作完整详情。
- **歌手 `mgArtist`、`mgArtistSongs`、`mgArtistAlbums`**：`https://app.u.nf.migu.cn/pc/bmw/singer/info/v1.1`、`/pc/bmw/singer/song/v1.0`、`/pc/bmw/singer/album/v1.0`，按官方 singerId 获取资料及分页；匿名 live。使用官方总量与分页结构归一，不能把首页一批当作全部作品；缺 id 或异常结构明确失败。
- **歌单 `mgPlaylist`、`mgPlaylistSongs`**：`https://app.c.nf.migu.cn/resource/playlist/v2.0` 取详情，`/MIGUM3.0/resource/playlist/song/v2.0` 分页取曲；匿名 live，保留官方歌单标识和分页状态。这里验证的是公开歌单读取，不是登录用户的私有收藏。
- **推荐 `mgRecommend`**：匿名公开入口为 `https://app.c.nf.migu.cn/pc/resource-dataloader/recommend-song/v1.0`（歌曲）与 `/MIGUM3.0/resource-dataloader/recommend-playlist/v1.0`（首页歌单），使用公开设备标识，不读写账号 cookie，均匿名 live 且业务码 `000000`。
  - `home`：官方首页路由 `recommend_playlist`、`scene=recommend_playlist`，返回官方推荐歌单卡片元数据；不逐项请求歌单详情，`playlists` 不是歌曲数组。
  - `today`/`daily`：`scene=TODAY_RECOMMEND`、`action=1`，可带页大小；匿名样本取得官方公共今日推荐歌曲。它是公共 feed，不是读取真实账号的每日画像，也不是旧 token 专属入口。
  - `personalFm`：`scene=PRIVATE_FM`、`algorithm=v1`、`action=1`，匿名每次固定返回 5 首；显式传 `size` 会以业务 400 拒绝，不悄悄截断或放宽。它只是官方匿名固定批次，不能宣传成真实私人电台或账号 FM。
  - `heart`/`heartMode`：适配器源码存在以公开 `songId` 取一批推荐的匿名分支，但最终 `OFFICIAL_RECOMMEND_ACCESS.migu` 只有 `home/daily/personalFm`，`heart` 没有登记、界面不开放。该分支不能算产品当前可用能力，本文不把“有代码”写成“已接入”。
  - `listen` 与未知场景：新 `mgRecommend` 明确业务 501，不用 `heart`、旧接口或每日歌单填空。旧 `mgTodayRecommend`、`mgHeartMode`、`mgListenFreely` 仍走需要账号 token 的 `requestMiguPersonalized`，没有真实账号 live，不等同于新匿名推荐；旧 `listen_freely` 不纳入最终 `mgRecommend`。
- **用户**：本轮没有匿名账号资料、收藏或 liked 能力接入，最终 `user` 缺失且没有对应上层入口。不得根据公开推荐或搜索结果推断真实账号身份、会员等级或私人收藏；适配器也没有可声称已 live 的用户成功路径。

### 9.8 验证范围、脱敏与回归清单

- 模块报告合计：QQ 4 个文件 31 项、酷狗 5 个文件 70 项、酷我 1 个文件 6 项、咪咕 4 个文件 42 项通过。它们是各模块永久回归的范围，不等于全仓类型检查、全仓测试或真机验收。live 复核使用匿名公开请求，永久测试只用 fixture/mock；没有提交真实登录会话、匿名引导值快照或临时 live 脚本。
- 在线请求中的匿名 Cookie、签名材料、设备标识和临时媒体 URL 只用于取得数据，本文只记录官方入口、调用方式、公开范围、可复现的规范结果和限制。不要把真实账号密码、短信验证码、Cookie、token、vkey、签名或带查询串的临时媒体地址写入文档、issue、测试或日志；匿名公开标识也不因“非本人账号”就任意扩散原始响应。
- 回归时先确认 `OFFICIAL_FEATURE_ACCESS`：QQ 无 `recommend`、`user`；酷狗仅额外登记 `recommend: authenticated`、`user: authenticated`；酷我只有普通能力和 `home`；咪咕普通能力及推荐为公开但无 `user`。再核对 `OFFICIAL_RECOMMEND_ACCESS`、`OFFICIAL_USER_ACCESS`，不能把低层已写函数等同于最终可调用。
- 验证每个公开入口时同时检查：用于请求的真实模块名、HTTP 与业务码、非空有效数据、规范化后的成功标记；验证限制时检查需要登录、无版权/付费、空结果、错误场景是否明确失败或降级。只看到 HTTP 200、一个页面文案、一个 SVG/空对象或另一个接口返回相似数据，都不足以记为成功。
- `docs/platform-login-api-1.2.3.spec.ts` 的在线能力契约只读静态能力和文档：核对章节标记、最终能力表、推荐/账号范围、关键官方入口/函数/限制文案；不联网、不需要任何账号。它证明文档与冻结的路由表一致，不把 mock 单测提升为接口已 live，也不能替代发版前对官方接口改版的复核。

### 9.9 播放取址回退与界面展示边界

- 播放取地址于 `src/services/audioSource.ts` 的 `resolveTrackSource` → `resolveOnlineUrl`。官方地址可用且不是仅试听时直接返回，不调用插件；官方接口不可用、仅返回试听地址或抛错时，再调用 `resolveByPlugin`。网易云的会员、登录失效、无版权等官方失败结果也走同一回退，不把“官方没有给完整地址”直接等同于“没有可尝试的播放来源”。
- 2026-12-19 纠正了旧声明门禁：在线来源的 `resolveByPlugin` 不再用 `getDeclaredPluginOnlineProviders` / `supportsDeclaredPluginCapability` 预审 `songUrl` 声明。候选直接从插件列表按 `PLATFORM_TO_PLUGIN_SOURCE` 映射取得，条件是该插件已启用、`status.state === "ready"`、对应来源的 `status.sources[pluginSource].actions` 实际包含 `musicUrl`，且不在本轮 `skipPluginIds` 中。因此只在 `sources.actions` 中声明 `["musicUrl"]` 的 LX 插件也可作为候选；不要求另外声明在线能力提供方。搜索专用（如只有 `musicSearch`）、未启用或未就绪的插件不接管取址。
- 多个就绪候选并发请求，最快返回有效地址者胜出；空地址、异常或已跳过的候选不会阻止其他候选。候选全部失败时保留插件取址失败，不误报成会员限制；没有可接管候选时，官方给出的会员/登录/版权/网络等错误仍按原语义反馈。官方仅返回试听时先争取插件的完整地址；只有插件未提供可用地址且设置允许试听才回退试听，否则明确报告试听关闭或取址失败。
- 该回退只决定“用哪个音源地址播放”，不是新的官方能力，也不把插件结果标成官方成功。官方功能矩阵、歌曲搜索、推荐和账号路由不因此扩大；真实账号登录、授权与权益校验仍由用户通过官方页面、官方会话或自己配置的插件完成，应用不代替用户登录、不伪造会员状态，也不保证插件一定返回可播放地址。永久回归在 `src/services/audioSource.spec.ts`，使用模拟官方结果与插件；不包含真实会员账号或真实取址凭据。
- 界面只展示曲目信息和原播放控件，UI 不呈现评分或分面文字：`src/components/list/SongList.vue` 与 `src/components/player/FullPlayer/layouts/mobile/MobileCoverPage.vue` 不挂载 `SongDisplayMeta`，列表与移动封面页不显示评分、分面字段或相应占位文案。
- 底栏已还原到 `e22bd81` 的原始布局：`src/components/player/CompactPlayerBar.vue` 与该提交逐字一致，根列为进度线加主行；主行使用 `min-h-16`、`items-center gap-3 px-4`，左侧 44px 封面（原 `resolveTrackCover` 压缩图回退）与紧邻的曲名/歌手列 `gap-0.5`、两行 `leading-tight`，右侧是并排的两个 44dp 圆形按钮组（12dp 间距），保留 `secondary` 播放/暂停键和幽灵列表键及原图标，不另造替换控件。`QueuePanel v-if="status.outerQueueOpen" @close="closeQueue"` 仍由列表键切换、由原关闭动作收起；不是删除或隐藏播放队列。界面不展示收藏、下载、音质、歌词按钮或 `SongDisplayMeta`。`CompactPlayerBar.spec.ts` 的三项还原回归锁定行布局、封面与文字相邻关系、按钮尺寸/可用性及真实点击切换队列；实现方报告三项通过，并在 Android 真机构建确认两键盒均为 44×44、同 y、x 为 277 与 333（间距 12），真实点击列表键可打开队列。
- 这是展示层边界，不是删除内部数据或实现：`src/components/song/SongDisplayMeta.vue`、`src/composables/useSongDisplay.ts` 以及评分/分面字段仍存在，`useSongDisplayIndex` 仍供封面解析与回退使用；不要据此宣称接口、存储或模型字段已移除。`CompactPlayerBar.spec.ts`、`MobileCoverDisplay.spec.ts`、`SongList.spec.ts` 与相关展示测试分别核对底栏原布局/操作、列表和移动封面页不出现这些元信息/占位文案，并验证原封面、歌曲信息与播放操作保留；它们不把内部组件或数据删除当作验收条件。
