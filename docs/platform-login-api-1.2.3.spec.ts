import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(process.cwd());
const docPath = join(repoRoot, "docs", "platform-login-api-1.2.3.md");
const doc = readFileSync(docPath, "utf8");

/** 读取仓库文本，供文档与最终实现的契约核对 */
const source = (relativePath: string): string => readFileSync(join(repoRoot, relativePath), "utf8");

/** 取指定二级标题到下一个二级标题之间的正文 */
const section = (number: number): string => {
  const marker = `\n## ${number}. `;
  const start = doc.indexOf(marker);
  if (start < 0) return "";
  const end = doc.indexOf("\n## ", start + marker.length);
  return doc.slice(start, end < 0 ? undefined : end);
};

/** 取指定三级平台小节正文 */
const platform = (heading: string): string => {
  const marker = `\n### ${heading}`;
  const start = doc.indexOf(marker);
  if (start < 0) return "";
  const end = doc.indexOf("\n### ", start + marker.length);
  return doc.slice(start, end < 0 ? undefined : end);
};

describe("Android 平台网页登录 API 文档", () => {
  it("保留版本标题与全部必需章节", () => {
    expect(doc).toMatch(/^# Android 平台网页登录 API（1\.2\.3）/);
    const titles = [
      "入口速查",
      "在应用里打开网页及手动登录步骤",
      "原生网页约束、脚本与最终判定",
      "分平台实现差异",
      "回调、终态、界面反馈与错误处理",
      "调试日志、脱敏与排障",
      "已知限制与当前处理汇总",
      "实现核对、验证范围与验收清单",
    ];
    titles.forEach((title, index) => {
      expect(section(index + 1)).toContain(`## ${index + 1}. ${title}`);
    });
  });

  it("三平台各有入口、流程、终态和验证失败替代说明", () => {
    const platforms = [
      ["4.1 QQ 音乐", "https://y.qq.com/", "uin"],
      ["4.2 酷狗音乐", "https://www.kugou.com/", "userid"],
      ["4.3 酷我音乐", "https://www.kuwo.cn/", "websid"],
    ];
    platforms.forEach(([heading, url, field]) => {
      const text = platform(heading);
      expect(text).toContain(url);
      expect(text).toContain(field);
      expect(text).toMatch(/入口/);
      expect(text).toMatch(/成功/);
      expect(text).toMatch(/取消/);
      expect(text).toMatch(/超时/);
      expect(text).toMatch(/人机验证/);
      expect(text).toMatch(/Cookie 登录/);
      expect(text).toMatch(/不能绕过|不能代替|不能解决|无法通过/);
    });
    expect(platform("4.1 QQ 音乐")).toContain("可见授权");
    expect(platform("4.1 QQ 音乐")).toContain("QQ_THEME");
    expect(platform("4.2 酷狗音乐")).toContain("regok.html");
    expect(platform("4.2 酷狗音乐")).toContain("不通过 `location.href`");
    expect(platform("4.3 酷我音乐")).toContain("LOCAL_CREDENTIAL_PLATFORMS");
  });

  it("记录实际调用链、终态、时限、日志与验证边界", () => {
    expect(doc).toContain("normalizeNativePlatformLoginResult");
    expect(doc).toContain("openPlatformLogin");
    expect(doc).toContain("handlePlatformLoginResult");
    expect(doc).toContain("PlatformLoginActivity");
    expect(doc).toContain("PlatformLoginScripts");
    expect(doc).toContain("PlatformLoginFlowPolicy");
    expect(doc).toContain("PlatformLoginBridgePolicy");
    expect(doc).toContain("savePlatformCookies");
    for (const status of ["success", "canceled", "timeout", "error", "unsupported"]) {
      expect(section(5)).toContain(`\`${status}\``);
    }
    for (const reason of [
      "completed",
      "user-canceled",
      "login-timeout",
      "webview-unavailable",
      "navigation-blocked",
      "credential-missing",
      "bridge-error",
      "unsupported-platform",
    ]) {
      expect(doc).toContain(`\`${reason}\``);
    }
    expect(doc).toMatch(/90,000ms|90 秒/);
    expect(doc).toMatch(/12,000ms|12 秒/);
    expect(doc).toContain("PlatformLogin");
    expect(doc).toContain("SplayerCookie");
    expect(doc).toContain("没有进行真机或模拟器");
    expect(doc).toContain("不会发送给官网");
    expect(doc).toContain("凭据已保存（未验证）");
    expect(doc).toContain("normalizeNativePlatformLoginResult");
    expect(doc).toContain("PlatformLoginBridgePolicy.resolve");
    expect(doc).toContain("sanitizePlatformLoginMessage");
    expect(doc).toContain("describePlatformLoginFailure");
    expect(doc).toContain("常量时间");
    expect(doc).toContain("可见 WebView");
    expect(doc).toContain("宽限结束只回到等待状态");
    expect(doc).toContain("所有页面阶段都只是提示或复核时机");
  });

  it("关键常量、入口与页面策略和当前实现一致", () => {
    const config = source("android/app/src/main/java/com/splayer/next/PlatformLoginConfig.kt");
    const flow = source("android/app/src/main/java/com/splayer/next/PlatformLoginFlowPolicy.kt");
    const scripts = source("android/app/src/main/java/com/splayer/next/PlatformLoginScripts.kt");
    const activity = source("android/app/src/main/java/com/splayer/next/PlatformLoginActivity.kt");
    const dialog = source("src/components/modals/PlatformLoginDialog.vue");

    const urls = [...config.matchAll(/loginUrl = "([^"]+)"/g)].map((match) => match[1]);
    expect(urls).toEqual(
      expect.arrayContaining([
        "https://www.kuwo.cn/",
        "https://www.kugou.com/",
        "https://y.qq.com/",
      ]),
    );
    urls
      .filter((url) =>
        ["https://www.kuwo.cn/", "https://www.kugou.com/", "https://y.qq.com/"].includes(url),
      )
      .forEach((url) => expect(doc).toContain(`<${url}>`));

    const timeout = flow.match(/LOGIN_TIMEOUT_MS = ([\d_]+)L/)?.[1];
    const grace = flow.match(/CREDENTIAL_GRACE_MS = ([\d_]+)L/)?.[1];
    expect(timeout).toBe("90_000");
    expect(grace).toBe("12_000");
    expect(activity).toContain("MAX_POPUP_WEBVIEWS = 4");
    expect(activity).toContain("SecureRandom");
    expect(activity).toContain("MessageDigest.isEqual");
    expect(activity).toContain("WebViewCompat.addWebMessageListener");
    expect(activity).toContain("addJavascriptInterface(FallbackPageBridge(web)");
    expect(activity).toContain("__splayerPlatformLoginNative");
    expect(activity).toContain("@JavascriptInterface");
    expect(activity).toContain("originOf(web.url)");
    expect(activity).toContain("dismissPopup(popups.last())");
    expect(flow).toContain('PAGE_MESSAGE_TYPE = "splayer-platform-login"');
    expect(scripts).toContain("window.splayerPlatformLogin");
    expect(scripts).toContain('Regex("[a-f0-9]{32}")');
    expect(scripts).toContain("/common/html/login/regok.html");
    expect(scripts).toContain("QQ_GRAPH_THEME");
    expect(scripts).toContain("KUGOU_FRAME_THEME");
    expect(scripts).toContain("staticssl.kugou.com");
    expect(activity).toContain("popupClosedMessage");
    expect(dialog).toContain("openDetailed");
    expect(dialog).toContain("loginNativeMessage");
    const account = source("src/components/settings/custom/PlatformAccount.vue");
    const feedback = source("src/utils/platformLoginFeedback.ts");
    expect(dialog).toContain("describePlatformLoginFailure");
    expect(dialog).toContain('from "@/utils/platformLoginFeedback"');
    expect(dialog).not.toContain("sanitizePlatformLoginMessage");
    expect(account).toContain("openWebLoginDetailed");
    expect(account).toContain("describePlatformLoginFailure");
    expect(account).toContain('from "@/utils/platformLoginFeedback"');
    expect(account).not.toContain("sanitizePlatformLoginMessage");
    expect(feedback).toContain("sanitizePlatformLoginMessage");
    expect(feedback).toContain("sanitizePlatformLoginMessage(feedback.message)");
    expect(doc).toContain("addJavascriptInterface");
    expect(doc).toContain("__splayerPlatformLoginNative");
    expect(doc).toContain("relayDeferred");
    expect(doc).toContain("staticssl.kugou.com");
    expect(doc).toContain("fail-closed");
    expect(doc).toContain("109 项通过");
  });

  it("说明不绕过验证且不包含真实凭据样例", () => {
    expect(doc).toMatch(/不会自动跳过|不绕过|不自动处理/);
    expect(doc).toContain("不要把账号密码填进 Cookie 框");
    expect(doc).toContain("不要向文档、issue、测试或日志提交真实 token、Cookie、验证码、密码");
    expect(doc).not.toMatch(
      /(?:^|[^A-Za-z0-9_])(?:MUSIC_U|qm_keyst|KuGouToken|websid|passport_csrf_token|pacmtoken)\s*=\s*(?!\.\.\.)[A-Za-z0-9%._-]{4,}/m,
    );
    expect(doc).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/);
  });

  it("列出的仓库源码路径都存在", () => {
    const paths = new Set(
      [...doc.matchAll(/`((?:src|shared|android)\/[^`\n]+\.(?:ts|vue|kt))`/g)].map(
        (match) => match[1],
      ),
    );
    expect(paths.size).toBeGreaterThan(10);
    [...paths].forEach((relativePath) => {
      expect(existsSync(resolve(repoRoot, relativePath)), relativePath).toBe(true);
    });
  });

  it("最终稿不保留待核对占位标记", () => {
    expect(doc).not.toContain("PENDING_UI_FEEDBACK");
    expect(doc).not.toContain("以最终实现核对");
    expect(doc).not.toContain("待主智能体核对");
  });

  it("不保留已纠正的旧流程说法", () => {
    for (const stale of [
      "只把首个允许的官方 HTTPS 地址交给主 WebView 加载",
      "宽限结束或原生判定无凭据",
      "`error` 才转成原生错误终态",
      "QQ 弹窗/入口 8s 未出现",
      "drainFallbackPageMessages",
      "原生每 500ms `drain",
      "官方主帧只读转发队列",
      "docs/platform-login-api-1.2.3.md:",
    ]) {
      expect(doc).not.toContain(stale);
    }
  });
});
