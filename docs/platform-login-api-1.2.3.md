# Android 平台登录、在线能力与通知栏歌词（1.2.3）

> 适用版本：Android 1.2.3。本文以当前 Android 源码为准，取代旧版 QQ 音乐／酷狗音乐／酷我音乐网页登录、官方直连接口与能力矩阵说明。文中“官方”只指应用内置的网易云音乐通路；第三方插件返回的内容不等同于应用官方能力。文档不包含真实 Cookie、Token、账号、签名密钥或可用于绕过验证的代码。

## 1. 最终范围

- 应用内网页登录、登录态校验、手动 Cookie 登录、账号资料与退出，只支持**网易云音乐**。
- 网易云音乐在线搜索与资源请求走应用内置官方适配器。QQ 音乐、酷狗音乐、酷我音乐、咪咕音乐的在线调用只走**已安装、已启用且就绪的插件**；应用不内置这四家的在线密钥、签名实现或匿名直连作为备用通道。
- 搜索页顶部平台是可独立选择的搜索范围；它与当前播放平台、登录平台、在线音源解析不是同一个开关，选中一个平台不会生成凭据、能力声明或成功结果。
- 通知栏歌词可优先显示翻译，设置默认关闭。通知栏收藏采用原生持久意图与恢复重放，播放通知保留上一首、下一首和收藏控制；能力与验证边界见第 6、8 节。

## 2. 网易云音乐：官方网页登录

### 2.1 入口与配置

- 原生登录配置在 `android/app/src/main/java/com/splayer/next/PlatformLoginConfig.kt`。`PlatformLoginSpecs.specs` 只有 `netease`：登录页 `https://music.163.com/login?targetUrl=%2Fdiscover`，官方域 `163.com`，成功主域 `music.163.com`、`y.music.163.com`。
- 页面使用普通 Android WebView UA，不伪装桌面 UA，不注入换肤脚本、自动填表或验证码逻辑；`PlatformLoginWebPolicy.requiresThemeCover` 恒为 `false`。原生只接受 HTTPS 默认端口、拒绝带用户信息的 URL，并以官方页面加载完成与官方 `MUSIC_U` Cookie 为据。
- 渲染层入口是 `src/platform/android/online/platformAuth.ts` 的 `openLoginWeb(platform)`、`setCookie(platform, cookie)` 与 `clearPlatformSession(platform)`；`openLoginWeb` 首先拒绝非网易云平台。Android 账号适配器工厂 `src/apis/login/android.ts` 只注册 `netease`。

### 2.2 调用链

1. `PlatformAccount.vue` 的“网页登录”调用已注册的 Android 适配器 `openWebLoginDetailed()`，最终进入 `openLoginWeb("netease")`。
2. 打开前清理旧的原生 WebView 会话与应用的网易云 Cookie 镜像；清理失败返回 `bridge-error`，不打开旧会话继续登录。
3. 原生 `PlatformLoginActivity` 打开官方登录页。用户自己选择登录方式并完成官方页面要求的验证；应用不代填账号密码，不提交登录表单，不处理或绕过官方验证码。JS、DOM 存储、Cookie 与多窗口仅用于页面正常工作，禁止明文混合内容、任意文件访问；来源只限配置的官方域。
4. 页面通过 `splayerPlatformLogin.postMessage` 报告状态。优先使用 Android WebView 的 `addWebMessageListener` 与一次性 32 位随机 nonce；只有系统不支持该桥时才使用受控的 `addJavascriptInterface` 回退 relay。原生校验消息类型、阶段、允许原因、当前页面官方来源与 nonce；页面自称“成功”不算成功。
5. 页面脚本每 600 ms 仅检查顶层页面是否能读到 `MUSIC_U`，存在时发一次 `returning/completed` 提示；不读取、不回传、不记录 Cookie 值，不自动点击登录。原生有 90 秒总超时；收到 returning 后最多再等 12 秒读取凭据，超时向 Activity 返回明确终态。
6. 原生以最终实际官方域 Cookie 为准：`PlatformLoginFlowPolicy` 仅在成功终态携带凭据，其他终态不携带；`PlatformLoginPolicy.hasCredential` 只认网易云非空 `MUSIC_U`。成功回传后适配器同步网易云 Cookie 域，并以 `src/platform/android/online/platformProfiles.ts` 请求官方 `https://music.163.com/api/w/nuser/account/get` 确认，最多 6 次、每次间隔 700 ms；校验不通过会清除本次登录态并返回错误，不会只凭页面提示宣称成功。
7. `PlatformAccount.vue` 成功后刷新资料；取消、超时、错误分别展示反馈并保留重试入口。旧适配器只返回布尔值时也归一到同一反馈模型；终态可见 `src/utils/platformLoginFeedback.ts`。

### 2.3 手动 Cookie 与退出

- 手动入口同样只属于网易云。输入先 trim，只提取 `MUSIC_U`；写入官方网易云 Cookie 域后同样向账号接口验证并刷新资料。无效、匿名或无法确认的凭据清除并提示；输入值不写日志，关闭弹窗即清空输入与过期请求。
- 退出调用 `clearPlatformSession("netease")`：清理原生 WebView 存储、OkHttp 对应平台 Cookie 与应用镜像，随后使账号资料失效。非网易云没有应用内登录/退出凭据通路，调用明确的 `unsupported-platform`，不再打开任何非网易云登录页或静默返回成功。
- 旧版 QQ 音乐、酷狗音乐、酷我音乐网页登录、酷我自动直达快捷登录、酷狗官方登录页内嵌腾讯验证码子帧、各平台手机号/扫码/Cookie 登录及相应平台主题脚本均不再是当前 Android 入口，不应按旧示例调用。非网易云页面即使由插件自行展示，也不在本应用的原生 `PlatformLoginActivity` 中，应用不接触其凭据。

### 2.4 账号状态

`src/platform/online/accountSync.ts` 的 Android 同步只刷新网易云：启动、窗体聚焦或恢复可见时拉取官方资料；网易云登录态或用户标识改变时刷新，退出时使在途请求失效并清理资料。资料接口只认带真实 `userId` 的非匿名账号，响应中的匿名标记不会被当成登录；非网易云没有账号适配器时返回 `null`，不写空资料冒充已登录。同步不修改搜索偏好或播放平台选择。

## 3. 界面：保留真实结果，不制造阻塞卡片

- 设置中的平台账号区仍保留网易云账号卡；非网易云的网页登录/账号卡不再作为可用入口。能力不可用的普通页面不显示统一“功能不可用”大卡片或警告卡，也不弹假成功：有真实本地或已声明插件结果就展示，否则走普通 neutral 空态，由控件原有 `disabled`/`title` 或行内短提示说明原因。
- Favorites、Liked、Daily、Cloud、Download、Search 已移除能力阻塞卡；Search 保留平台旁的 inline `selectedPlatformHint` 说明。Favorites、Liked、Daily 的 `fallbackNote` 如有内容，仅为无边框、无背景、无圆角的 inline 小字，明确“来源／兜底”而非假装是原在线能力。
- FmModeDialog 不再显示不可用警告条；FM/私人 FM 入口在实际不可用或登录要求不满足时保留禁用与 title。SideBar 的心形入口按实际可用性显示，不能提供心形功能时隐藏，不弹假失败。
- 界面只显示原控件和歌曲已有字段；不向用户展示“评分”“分面”等内部字段文字。封面缺失时只作内部显示回退，不伪造元数据或把它当成在线能力成功。收藏、日推、云盘、下载等未命中真实数据时保持真实空态，不以示例歌曲或本地随机列表冒充。

## 4. 非网易云在线能力：插件宿主契约

### 4.1 安全边界与声明

- 非网易云的网络请求、音源凭据、账号 Cookie、设备标识和签名参数由插件自己维护；应用不收集这些平台的凭据，不提供官方验证码绕过，不内置这些平台的在线密钥。插件可以访问自己实现的官方匿名接口或用户已授权的服务，但必须自行承担接口变更、权限与合规责任。
- 插件必须通过 `musicOnlineApi` 宿主动作明确执行。能力声明来自插件清单头部 `@platforms` 与 `@capabilities` 的组合，以及运行时 `splayer.register({ onlineCapabilities: [{ platform, features }] })`；宿主只接受合法平台及白名单特性并去重。缺少任一头部字段、空声明、非法名称不推断为可用。
- 只有同时满足“已安装并启用、运行时 `state === "ready"`、当前实时声明支持该平台和能力”的插件才会被调用。禁用、出错、重载中、只是已安装或上一次运行留有缓存均不算提供方。`getDeclaredPluginOnlineProviders` 与派发前复查均基于实时状态。
- 声明是调用前置条件，不是功能或质量保证。宿主不内置任何第三方平台的搜索、播放、歌词、会员或账号实现，也不因为平台名、插件名或来源自动认作官方。第三方接口可能变更、限流、要求登录、付费或仅返回试听；只有插件实际返回的有效结果才会展示。

### 4.2 `musicOnlineApi` 调用链

1. 渲染层调用统一在线接口；`src/platform/android/online/index.ts` 对 `netease` 走内置官方适配器，对其他平台进入 `callPluginPlatform`，不回落内置非网易云直连。
2. `src/platform/android/online/plugin/provider.ts` 以 `PLUGIN_ONLINE_API_FEATURES` 把实际接口名映射成标准特性；未列出的名字，例如推荐子场景、账号资料、登录或会员接口，直接返回 404，不交给插件猜。
3. 宿主筛选声明该特性的就绪插件，调用其 `musicOnlineApi({ platform, name, params })`。插件可返回 `{ ok: true, body | data }`、`{ ok: false, status?, body? | error? }` 或 `{ status, body }`；成功主体不得为空，HTTP 状态码必须在 100–599。
4. 返回 `status < 400` 的首个成功结果即采用；业务包装仍须符合上层约定（例如 `code` 缺省或为 200）。400 以下不代表账号/VIP授权：试听、空地址、业务错误仍按真实响应处理。
5. 无白名单接口或无就绪声明者返回 404；插件回调超时（`musicOnlineApi` 宿主预算 15 秒）为 504；返回结构非法、执行异常为 502；上游返回的非成功状态和主体保留。多个合格插件依次尝试，全部失败时返回最后一次明确失败；不把失败改写成空成功。调用结果不代表宿主为插件的上游行为作保证。

### 4.3 四平台可声明范围

| 平台     | 标准特性（需逐个明确声明）                                                                      | 当前应用边界                                                                                                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| QQ 音乐  | `search`、`songUrl`、`songDetail`、`lyrics`、`comments`、`album`、`artist`、`playlist`、`cover` | `song_url`/`songUrl`、`song_info`/`song_detail`/`songDetail`、`lyric`/`lyrics`、`comment`、`song_list`/`songList`/`playlist` 等是同一标准特性的别名；推荐/用户/会员与登录不在插件直通白名单 |
| 酷狗音乐 | `search`、`songUrl`、`songDetail`、`lyrics`、`comments`、`album`、`artist`、`playlist`          | `song_url_v1`/`song_url`/`songUrl`、`lyric`/`lyrics`、`album_detail`、`artist_detail`、`playlist_detail` 等为别名；封面、推荐、账号/VIP不在标准映射内                                       |
| 酷我音乐 | `search`、`songUrl`、`songDetail`、`lyrics`、`comments`、`cover`、`album`、`artist`、`playlist` | 含搜索专辑/歌手/歌单、歌曲详情/批量详情、热评、专辑/歌手/歌单详情等别名；日推、私人 FM、心形、用户资料不在直通白名单                                                                        |
| 咪咕音乐 | `search`、`songUrl`、`songDetail`、`lyrics`、`comments`、`cover`、`album`、`artist`、`playlist` | 含歌曲/专辑详情与歌曲列表、歌手/明星详情及歌曲/专辑、歌单详情与歌曲等别名；推荐/用户/会员不在直通白名单                                                                                     |

这张表是**宿主允许的协议范围**，不是“已内置或已验收某插件的全部接口”。匿名可用、需要登录、需付费或接口已失效，以用户实际安装插件的版本、账号状态和返回为准；应用不宣称已打通某平台的会员、VIP、付费曲库、私有推荐或账号收藏。此前对旧内置官方实现的逐接口圈定结果不再适用于当前版本，不能据此声称安装任意插件就具备同等能力。

### 4.4 播放、下载与展示元数据的实际回退

- **播放**（`src/services/audioSource.ts`）：本地/下载/缓存优先，随后进入在线解析。非网易云曲目只调用 `callPluginPlatform(platform, "song_url", …)`，要求插件实时声明 `songUrl`，不回落应用内置官方接口。网易云先取其官方地址；官方失败或只有试听时，再尝试实际就绪且 `sources.actions` 包含 `musicUrl` 的插件（LX 仅提供 `musicUrl`、未注册整个 `onlineCapabilities` 的插件不会因此被误排除），按源键 `wy` 取址，上一成功插件只影响候选顺序。只有插件都未取得有效完整地址时，才按设置决定是否使用官方试听；不会把试听说成完整歌曲，不伪造成功。插件原生曲目仍先要求其来源 `musicUrl` 可用，插件失败后仅网易云来源可试官方地址。
- **下载**（`src/services/download/source.ts`）：网易云先官方下载接口，失败后才用就绪 `musicUrl` 插件且拒绝试听；非网易云仅用实时声明 `songUrl` 的插件结果且拒绝试听，不用网易云官方或旧内置直连兜底。插件未返回可下载 URL/试听/失败时返回无源，由原下载流程提示。
- **展示补全**（`src/services/songDisplayOnline.ts`、`src/composables/useSongDisplay.ts`）：网易云歌曲详情仍走内置官方适配器；四家非网易云只通过已声明 `songDetail` 的插件请求 `song_info`/`song_detail` 等别名并转换实际有效字段。失败不写虚构字段、不把内部回退当在线成功；插件返回的元数据由插件及上游负责。
- **账号/偏好**：真实登录或授权始终由用户在对应官方页面完成，并留在插件自己的会话；应用不代持非网易云账号。切换播放源、搜索平台、安装插件或选中一首歌都不会自动登录、购买或获得会员授权；推荐、私人 FM、心形/喜欢、用户收藏和账号资料没有声明通路时走 neutral 不可用/登录态提示，不跨平台偷偷换源。

## 5. 通知栏歌词：显示翻译

- 设置位于 `src/settings/categories/lyric.ts`：父开关 `notificationLyricAsTitle`（通知栏歌词）下新增 `notificationLyricShowTranslation`（简体中文“显示为翻译”），简体/繁体/英文/日文均有文案，默认 `false`。只有父开关开启时子开关可用；关闭父开关不保留通知栏翻译展示。
- 渲染层 `src/services/lyric/notificationTimeline.ts` 的 `notificationLineText(line, showTranslation)`、`buildNotificationLyricMarks` 同时构造原文 `text` 与优先翻译 `translatedText`，保留空译文回退；`src/composables/useNotificationLyric.ts` 将父/子开关状态纳入当前行、预取、签名与更新 payload。子开关变化会重发当前行和预取窗口，不只等下一行。
- 原生 `SplayerPlayerPlugin.kt` 的 `notificationLyricText` 在 `timeline.showTranslation=true` 时使用 `mark.translatedText.ifEmpty { mark.text }`，否则保持原文。没有翻译时显示原文；翻译歌词不改变歌词时间戳、不重新解析文件、不改变播放位置或播放器状态。关闭父开关清空/恢复原通知栏行为，关闭子开关回到原文。

## 6. 通知栏收藏与后台控件：原生意图与恢复重放

- **离线点击先记终态**：`SplayerPlayerPlugin.kt` 的媒体会话自定义动作 `ACTION_TOGGLE_LIKE` 先交给 `toggleLikeFromNotification()`。歌曲身份存在时，`FavoriteChanges.kt` 生成 `requestId`，把曲目的**期望终态** `liked` 而非“再翻转一次”写入原生快照；`NativeLikeStore` 用同步 `commit()` 持久化，并立即更新会话收藏按钮和通知。`likeChanged` 只是尽力恢复提示，渲染层被冻结或事件未送达不等于点击丢失。
- **连续点击与迟到回写**：同曲同来源的未确认意图合并，保留最后一次期望终态，重放不会重复翻转；仅同曲且 `revision` 小于原生已记版本的渲染层回写会被丢弃。存在未确认意图时，旧渲染状态也不能覆盖通知栏的乐观显示。
- **恢复后以权威存储为准**：`src/platform/android/adapters/favoriteRecovery.ts` 在原生事件、回到前台、重新联网或可见性恢复时触发，首次安装另有 1200 ms 补偿触发；单飞重放最多 8 轮，等待中的并发操作不确认、下轮重试，异常保留意图交给后续触发而不无限自旋。本地库写入后核对；网易云仅在已登录且无同曲并发操作时按需同步，未登录或并发中不伪成功；流媒体先刷新取权威值，不同才按需操作并再次核对。只有权威结果等于期望终态才按 `requestId` 发 `ackFavoriteChanges` 移除意图；拒绝则按 `requestId` 发 `rejectFavoriteChanges`，且仅当被拒项影响当前显示曲目时回滚按钮/通知。缺歌曲身份时不入队，仍交回原有渲染层命令。
- **后台控件与曲目归属**：系统媒体动作继续提供上一首、下一首、收藏。收藏由原生先记终态；下一首仅在原生播放器预置窗口确有其下一项时直接前进，否则上一首/下一首以 `command` 事件交给渲染层。这条边界不等于渲染进程被系统杀掉后仍能切换任意播放队列。原生另保留非空根媒体项的元数据、曲目 id 与来源，绕回根项时优先恢复该归属，避免空元数据清空通知栏收藏上下文。
- **验收口径**：上述为当前冻结实现与逻辑契约。`FavoriteChangesTest.kt` 的纯函数单测覆盖编码往返、幂等确认、连点合并、迟到回写、拒绝回滚和切歌保留；新增 JS 恢复接线尚无独立单测。测试、类型检查与构建结果见第 8 节；真机通知栏实测仍待验收，不以单元测试、模拟器启动或既有播放回归代替真机或所有厂商 ROM 的通过声明。

## 7. 调试日志与排障

- 原生页面阻断、超时、取消、异常均有终态与原因；JS 适配器与账号刷新只在控制台记录平台名/错误类型或通用异常，不输出 Cookie、Token 或手动输入。Android Logcat 可按 `Splayer` 相关 tag 查看生命周期；具体字段以源码为准，本文不提供抓取真实凭据的方法。
- 网易云登录失败：先用普通浏览器确认官方账号可正常登录、设备时间正确，再在应用内重试。取消不是登录成功；网页 has cookie 但账号接口仍匿名，多数是退出未完成、网络不可达或账号服务不可用，应用会清除本次伪成功。不要粘贴账号密码到日志或 issue。
- 非网易云无搜索/歌词/封面/播放：先确认插件已安装、启用且状态为 ready，并声明对应平台与精确特性。只装 LX 脚本不够：仅 `musicUrl` 可参与网易云播放兜底，不会自动产生 `search`、歌词、评论、推荐或账号能力。插件错误先查插件自身文档与返回，不支持时界面保持空态或真实失败，不要求应用内置官方密钥。
- 通知栏不显示翻译：确认通知栏歌词父开关已开、歌曲时间轴同时有原文和译文、系统通知权限与媒体通知未被关闭。译文缺失时按设计显示原文，不是静默失败；仅有设置开关变化而播放器未运行时不会凭空生成歌词。

## 8. 验证证据与源码索引

- 网页登录原生机：`android/app/src/test/java/com/splayer/next/PlatformLogin*Test.kt` 覆盖官方域/桥消息/nonce/终态/Cookie策略；渲染层 `src/platform/android/online/login.spec.ts`、`platformAuth.spec.ts`、`src/platform/online/accountSync.spec.ts` 覆盖仅网易云、清理/写入/校验失败与账号同步，`src/utils/platformLoginFeedback.ts` 统一反馈文案。
- 插件宿主：`src/platform/android/plugin-host/online-capability.spec.ts`、`online-capabilities.registry.spec.ts`、`src/platform/android/online/plugin/provider.spec.ts`、`routing/planner.spec.ts`、`availability.spec.ts` 覆盖声明规范化、启用/就绪门禁、接口白名单与失败状态；`src/services/audioSource.spec.ts`、`src/services/download/source.spec.ts`、`src/services/songDisplayOnline.spec.ts` 覆盖内置官方与插件边界、匿名/试听与音乐地址失败。
- 界面与通知：`src/composables/useNotificationLyric.spec.ts`、`src/services/lyric/notificationTimeline.spec.ts`、`android/app/src/test/java/com/splayer/next/plugins/NotificationLyricTextsTest.kt` 覆盖默认关闭、两级开关、译文回退和原生读取。收藏状态机由 `android/app/src/test/java/com/splayer/next/plugins/FavoriteChangesTest.kt` 覆盖；`src/platform/android/adapters/favoriteRecovery.ts` 接权威存储与确认/拒绝协议，`src/platform/android/adapters/playback.ts` 安装恢复触发器，`src/stores/library.ts` 合并原生结果。定向验证为 Native `FavoriteChangesTest` 5/5、Web TypeScript 检查通过、既有 `playback.spec.ts` 25/25。主智能体最终全量回归：Web 225 个测试文件、1806 项全部通过，Android JVM 15 个测试报告共 108 项全部通过，node 与 web typecheck 0 错；1.2.3 debug APK 已构建、签名校验、安装并在模拟器启动到非空白主页。新增 JS `favoriteRecovery.ts` 尚无独立单测；真机通知栏实测仍待用户验收，不以全量单测或模拟器启动冒充实测。
- 文档契约：`docs/platform-login-api-1.2.3.spec.ts` 校验本文保留网易云调用链、移除旧多平台登录入口、不将声明当实测、不冒充官方/VIP、不含真实凭据，并核对关键源码路径。
- 以上是代码与回归范围，不等于对真实账号、真实支付/VIP、所有插件或所有厂商 ROM 的实测承诺。应用不在仓库内保存真实登录材料；插件侧的匿名/登录/VIP 行为以对应插件发布说明与交付实测记录为准，后台收藏表现以最终回归及真机实测记录为准。
