import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import type { PlatformProfile } from "@shared/types/platform";
import PlatformAccount from "./PlatformAccount.vue";

const mocks = vi.hoisted(() => ({
  profile: null as unknown,
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  adapter: {
    displayNameKey: "settings.platformLogin.platform.qqmusic",
    userIdLabel: "UIN",
    fetchProfile: vi.fn(async () => null),
    logout: vi.fn(async () => {}),
    openWebLogin: vi.fn(async () => false),
    setCookie: vi.fn(async () => false),
    qrLogin: vi.fn(async () => null),
  },
}));

vi.mock("@/stores/data", () => ({
  useDataStore: () => ({
    getPlatformProfile: () => mocks.profile,
    setPlatformProfile: vi.fn(),
    clearPlatformProfile: vi.fn(),
  }),
}));
vi.mock("@/apis/login/platform", () => ({
  getPlatformAccountAdapter: () => mocks.adapter,
}));
vi.mock("@/composables/useToast", () => ({
  toast: mocks.toast,
}));
vi.mock("@/utils/config", () => ({ REPO_NAME: "SPlayer-Next" }));

/** 已废弃的账号引导文案，保留在测试语言包中用于捕获任何残留引用 */
const retiredCopy = [
  "登录 QQ音乐 账号",
  "登录后可获取对应平台播放地址",
  "将打开官方 QQ音乐 登录页，完成登录后返回应用即可自动同步账号",
  "登录网页版 QQ音乐 后，从浏览器开发者工具复制 Cookie 并粘贴到下方",
];

/** 挂载平台登录卡片，保留功能标签并装入已废弃的说明文案 */
const mountCard = () =>
  mount(PlatformAccount, {
    props: { platform: "qqmusic" as const },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: "zh-CN",
          missingWarn: false,
          fallbackWarn: false,
          messages: {
            "zh-CN": {
              common: { cancel: "取消", confirm: "确认" },
              settings: {
                platformLogin: {
                  title: "登录 {name} 账号",
                  desc: "登录后可获取对应平台播放地址",
                  loginWebTip: "将打开官方 {name} 登录页，完成登录后返回应用即可自动同步账号",
                  cookieHint: "登录网页版 {name} 后，从浏览器开发者工具复制 Cookie 并粘贴到下方",
                  platform: { qqmusic: "QQ音乐" },
                  logout: "退出登录",
                  logoutTitle: "退出 {name} 登录",
                  logoutConfirm: "确定退出当前 {name} 账号（{user}）吗？",
                  manualCookie: "Cookie 登录",
                  loginQr: "扫码登录",
                  loginWeb: "网页登录",
                  openWebLogin: "打开 {name} 网页登录",
                  cookieTitle: "设置 {name} Cookie",
                  cookiePlaceholder: "请输入 Cookie",
                  notice: {
                    canceled: "已取消登录，当前账号未更改，可重新选择登录方式",
                    timeout: "登录超时，请重新打开网页登录，或改用其他登录方式",
                  },
                },
              },
            },
          },
        }),
      ],
      stubs: {
        SDialog: { template: "<div><slot/><slot name='footer' :close='() => {}'/></div>" },
        SDropdownMenu: true,
        SLogo: true,
        SInput: true,
        QrLoginPanel: true,
        SButton: { template: "<button><slot/></button>" },
        STag: { template: "<span class='tag'><slot/></span>" },
        IconLucideMusic: { template: "<i class='icon-music'/>" },
        IconLucideUnplug: true,
        IconLucideKey: true,
        IconLucideQrCode: true,
        IconLucideChevronDown: true,
        IconLucideLogIn: true,
        IconLucideX: true,
      },
    },
  });

const profile: PlatformProfile = {
  userId: "10086",
  nickname: "听歌的人",
  avatarUrl: "https://example.com/avatar.png",
  isVip: true,
};

describe("平台登录卡片", () => {
  beforeEach(() => {
    mocks.profile = null;
    for (const method of Object.values(mocks.toast)) method.mockReset();
    delete (mocks.adapter as { openWebLoginDetailed?: unknown }).openWebLoginDetailed;
    delete (mocks.adapter as { setCookieDetailed?: unknown }).setCookieDetailed;
  });

  it("游客态保留平台标签、占位图标与登录控件，但不渲染任何说明文案", async () => {
    const wrapper = mountCard();
    await flushPromises();

    expect(wrapper.find(".tag").text()).toBe("QQ音乐");
    expect(wrapper.find(".icon-music").exists()).toBe(true);
    expect(wrapper.find("img").exists()).toBe(false);
    const text = wrapper.text();
    for (const copy of retiredCopy) expect(text).not.toContain(copy);
    expect(text).toContain("Cookie 登录");
    expect(text).toContain("扫码登录");
    expect(text).toContain("网页登录");
    wrapper.unmount();
  });

  it("已登录时仅展示头像、昵称与 VIP，不再渲染账号 UIN 说明", async () => {
    mocks.profile = profile;
    const wrapper = mountCard();
    await flushPromises();

    expect(wrapper.get("img").attributes("src")).toBe(profile.avatarUrl);
    const text = wrapper.text();
    expect(text).toContain(profile.nickname);
    expect(text).toContain("VIP");
    expect(text).toContain("退出登录");
    expect(wrapper.find(".icon-music").exists()).toBe(false);
    expect(text).not.toContain("UIN");
    expect(text).not.toContain(profile.userId);
    for (const copy of retiredCopy) expect(text).not.toContain(copy);
    wrapper.unmount();
  });

  it("窄屏下身份区单独成行、动作按钮可换行，避免名称与图标被挤压", async () => {
    const wrapper = mountCard();
    await flushPromises();

    const card = wrapper.get("[class*='lt-md:flex-col']");
    expect(card.classes()).toContain("justify-between");
    const actions = wrapper.get("[class*='flex-wrap']");
    expect(actions.classes()).toContain("shrink-0");
    expect(wrapper.get("[class*='min-w-0']").classes()).toContain("flex-1");
    wrapper.unmount();
  });

  it("网页登录取消时保留登录按钮并在卡片内展示反馈", async () => {
    Object.assign(mocks.adapter, {
      openWebLoginDetailed: vi.fn(async () => ({
        ok: false,
        error: "canceled",
        status: "canceled",
        reason: "user-canceled",
      })),
    });
    const wrapper = mountCard();
    await flushPromises();
    const findButton = (text: string) =>
      wrapper.findAll("button").find((button) => button.text().includes(text));
    await findButton("网页登录")!.trigger("click");
    await flushPromises();

    expect(mocks.toast.info).toHaveBeenCalledWith("已取消登录，当前账号未更改，可重新选择登录方式");
    expect(mocks.toast.error).not.toHaveBeenCalled();
    expect(wrapper.get("[role='status']").text()).toContain("已取消登录");
    expect(findButton("网页登录")!.attributes("disabled")).toBeUndefined();
    expect(findButton("Cookie 登录")).toBeDefined();
    wrapper.unmount();
  });

  it("网页登录超时时展示警告与脱敏后的原生说明，并允许重试", async () => {
    Object.assign(mocks.adapter, {
      openWebLoginDetailed: vi.fn(async () => ({
        ok: false,
        error: "network",
        status: "timeout",
        reason: "login-timeout",
        message: "  等待用户操作超时\n请重试  ",
      })),
    });
    const wrapper = mountCard();
    await flushPromises();
    const findButton = (text: string) =>
      wrapper.findAll("button").find((button) => button.text().includes(text));
    await findButton("网页登录")!.trigger("click");
    await flushPromises();

    const message = "登录超时，请重新打开网页登录，或改用其他登录方式";
    expect(mocks.toast.warning).toHaveBeenCalledWith(message);
    expect(mocks.toast.error).not.toHaveBeenCalled();
    const notice = wrapper.get("[role='status']");
    expect(notice.text()).toContain(message);
    expect(notice.text()).toContain("（等待用户操作超时 请重试）");
    expect(findButton("网页登录")!.attributes("disabled")).toBeUndefined();
    wrapper.unmount();
  });
});
