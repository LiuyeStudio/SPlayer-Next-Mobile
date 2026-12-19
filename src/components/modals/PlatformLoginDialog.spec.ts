import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { defineComponent, h } from "vue";
import type { PlatformAccountAdapter, QrLoginAdapter } from "@/apis/login/platform";
import type { Platform, PlatformProfile } from "@shared/types/platform";
import PlatformLoginDialog from "./PlatformLoginDialog.vue";
import zhCN from "@/i18n/locales/zh-CN.json";

const mocks = vi.hoisted(() => ({
  adapter: null as PlatformAccountAdapter | null,
  getAdapter: vi.fn(),
  refresh: vi.fn(),
  invalidate: vi.fn(),
  setProfile: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastWarning: vi.fn(),
}));

vi.mock("@/apis/login/platform", () => ({ getPlatformAccountAdapter: mocks.getAdapter }));
vi.mock("@/platform/online/accountSync", () => ({
  refreshPlatformAccount: mocks.refresh,
  invalidatePlatformAccount: mocks.invalidate,
}));
vi.mock("@/stores/data", () => ({
  useDataStore: () => ({ setPlatformProfile: mocks.setProfile }),
}));
vi.mock("@/composables/useToast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
    warning: mocks.toastWarning,
  },
}));
vi.mock("@/composables/useResponsiveLayout", () => ({
  useResponsiveLayout: () => ({ isCompact: false }),
}));

const SDialog = defineComponent({
  name: "SDialog",
  props: { open: { type: Boolean, default: false }, title: String },
  emits: ["update:open"],
  setup(props, { slots, emit }) {
    return () =>
      props.open
        ? h("div", { class: "dialog" }, [
            props.title ? h("h2", props.title) : null,
            slots.default?.(),
            slots.footer?.({ close: () => emit("update:open", false) }),
          ])
        : null;
  },
});

const SButton = defineComponent({
  name: "SButton",
  inheritAttrs: false,
  props: { disabled: Boolean, loading: Boolean },
  emits: ["click"],
  setup(props, { slots, emit, attrs }) {
    return () =>
      h(
        "button",
        {
          ...attrs,
          disabled: props.disabled || props.loading,
          onClick: () => emit("click"),
        },
        [slots.icon?.(), slots.default?.()],
      );
  },
});

const SInput = defineComponent({
  name: "SInput",
  props: { modelValue: { type: String, default: "" }, disabled: Boolean, placeholder: String },
  emits: ["update:modelValue"],
  setup(props, { emit }) {
    return () =>
      h("textarea", {
        value: props.modelValue,
        disabled: props.disabled,
        placeholder: props.placeholder,
        onInput: (event: Event) =>
          emit("update:modelValue", (event.target as HTMLTextAreaElement).value),
      });
  },
});

const QrLoginPanelStub = defineComponent({
  name: "QrLoginPanel",
  emits: ["success"],
  setup(_, { emit }) {
    return () => h("button", { class: "qr-success", onClick: () => emit("success") }, "qr-success");
  },
});

const i18n = createI18n({
  legacy: false,
  locale: "zh-CN",
  messages: { "zh-CN": zhCN },
});

const profile: PlatformProfile = {
  userId: "42",
  nickname: "测试用户",
  avatarUrl: "https://example.com/42.jpg",
  isVip: false,
};

/** 创建可赋值的平台账号适配器 */
const createAdapter = (): PlatformAccountAdapter => ({
  displayNameKey: "settings.platformLogin.platform.netease",
  userIdLabel: "UID",
  openWebLogin: vi.fn(async () => false),
  setCookie: vi.fn(async () => false),
  fetchProfile: vi.fn(async () => null),
  logout: vi.fn(async () => {}),
});

/** 创建扫码登录适配器 */
const createQrAdapter = (): QrLoginAdapter => ({
  create: vi.fn(async () => ({ key: "key", content: "content" })),
  check: vi.fn(async () => ({ state: "success" as const })),
});

/** 创建带本地交互控件的登录弹窗 */
const mountDialog = (platform: Platform = "netease", open = true): VueWrapper =>
  mount(PlatformLoginDialog, {
    props: { open, platform },
    global: {
      plugins: [i18n],
      stubs: {
        SDialog,
        SButton,
        SInput,
        QrLoginPanel: QrLoginPanelStub,
        PlatformMark: true,
      },
    },
  });

/** 按可见文案查找弹窗按钮 */
const findButton = (wrapper: VueWrapper, text: string) =>
  wrapper.findAll("button").find((button) => button.text().includes(text));

/** 打开 Cookie 弹窗并填入内容 */
const fillCookie = async (wrapper: VueWrapper, cookie = "  key=value  "): Promise<void> => {
  const openButton = findButton(wrapper, "Cookie 登录");
  expect(openButton).toBeDefined();
  await openButton!.trigger("click");
  await wrapper.find("textarea").setValue(cookie);
};

describe("PlatformLoginDialog", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getAdapter.mockReset().mockImplementation(() => mocks.adapter);
    mocks.refresh.mockReset();
    mocks.invalidate.mockReset();
    mocks.setProfile.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
    mocks.toastInfo.mockReset();
    mocks.toastWarning.mockReset();
    mocks.adapter = createAdapter();
  });

  it("只为适配器真实提供的入口渲染按钮", () => {
    mocks.adapter = {
      displayNameKey: "settings.platformLogin.platform.netease",
      userIdLabel: "UID",
      fetchProfile: async () => null,
      logout: async () => {},
    };
    const wrapper = mountDialog();
    expect(wrapper.text()).toContain("网易云音乐");
    expect(wrapper.text()).toContain("选择一种登录方式");
    expect(wrapper.findAll("button").map((button) => button.text())).toEqual(["取消"]);

    mocks.adapter = {
      displayNameKey: "settings.platformLogin.platform.netease",
      userIdLabel: "UID",
      fetchProfile: vi.fn(async () => null),
      logout: vi.fn(async () => {}),
      openWebLogin: vi.fn(),
      setCookie: vi.fn(),
      qrLogin: createQrAdapter(),
    };
    const full = mountDialog();
    expect(findButton(full, "打开 网易云音乐 网页登录")).toBeDefined();
    expect(findButton(full, "Cookie 登录")).toBeDefined();
    expect(findButton(full, "扫码登录")).toBeDefined();
  });

  it("网页登录成功后刷新资料并关闭弹窗", async () => {
    vi.mocked(mocks.adapter!.openWebLogin!).mockResolvedValue(true);
    mocks.refresh.mockResolvedValue(profile);
    const wrapper = mountDialog();
    await findButton(wrapper, "打开 网易云音乐 网页登录")!.trigger("click");
    await flushPromises();

    expect(mocks.refresh).toHaveBeenCalledWith("netease");
    expect(mocks.toastSuccess).toHaveBeenCalledWith("网易云音乐 登录成功：测试用户");
    expect(wrapper.emitted("success")).toHaveLength(1);
    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
    expect(wrapper.find("button").attributes("disabled")).toBeUndefined();
  });

  it("取消网页登录时保留当前账号、展示取消提示并允许重试", async () => {
    mocks.adapter!.openWebLoginDetailed = vi.fn(async () => ({
      ok: false,
      error: "canceled",
      status: "canceled" as const,
      reason: "user-canceled" as const,
    }));
    const wrapper = mountDialog();
    await findButton(wrapper, "打开 网易云音乐 网页登录")!.trigger("click");
    await flushPromises();

    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.toastInfo).toHaveBeenCalledWith("已取消登录，当前账号未更改，可重新选择登录方式");
    const feedback = wrapper.get("[data-login-feedback]");
    expect(feedback.attributes("role")).toBe("status");
    expect(feedback.text()).toContain("已取消登录");
    expect(findButton(wrapper, "打开 网易云音乐 网页登录")!.attributes("disabled")).toBeUndefined();
    expect(wrapper.emitted("success")).toBeUndefined();
  });

  it("网页登录超时时展示警告与脱敏后的原生说明，并保留重试入口", async () => {
    mocks.adapter!.openWebLoginDetailed = vi.fn(async () => ({
      ok: false,
      error: "network",
      status: "timeout" as const,
      reason: "login-timeout" as const,
      message: "  等待用户操作超时\n请重试  ",
    }));
    const wrapper = mountDialog();
    await findButton(wrapper, "打开 网易云音乐 网页登录")!.trigger("click");
    await flushPromises();

    const text = "登录超时，请重新打开网页登录，或改用其他登录方式";
    expect(mocks.toastWarning).toHaveBeenCalledWith(text);
    expect(mocks.toastError).not.toHaveBeenCalled();
    const feedback = wrapper.get("[data-login-feedback]");
    expect(feedback.attributes("role")).toBe("alert");
    expect(feedback.text()).toContain(text);
    expect(feedback.text()).toContain("等待用户操作超时 请重试");
    expect(findButton(wrapper, "打开 网易云音乐 网页登录")!.attributes("disabled")).toBeUndefined();
    expect(wrapper.emitted("success")).toBeUndefined();
  });

  it("QQ 网页登录失败后提示改用 Cookie 或微信扫码，不渲染不可用的 QQ 扫码入口", async () => {
    mocks.adapter = {
      displayNameKey: "settings.platformLogin.platform.qqmusic",
      userIdLabel: "UIN",
      fetchProfile: vi.fn(async () => null),
      logout: vi.fn(async () => {}),
      setCookie: vi.fn(),
      openWebLoginDetailed: vi.fn(async () => ({
        ok: false,
        status: "error" as const,
        reason: "navigation-blocked" as const,
      })),
      qrLoginOptions: [
        {
          key: "wx",
          labelKey: "settings.platformLogin.loginQrWX",
          adapter: createQrAdapter(),
        },
      ],
    };
    const wrapper = mountDialog("qqmusic");
    await findButton(wrapper, "打开 QQ音乐 网页登录")!.trigger("click");
    await flushPromises();

    expect(mocks.toastError).toHaveBeenCalledWith("登录页跳转被拦截，请重试或改用其他登录方式");
    expect(wrapper.get("[data-login-alternatives]").text()).toContain("Cookie 登录");
    expect(wrapper.get("[data-login-alternatives]").text()).toContain("微信扫码登录");
    expect(findButton(wrapper, "QQ 扫码登录")).toBeUndefined();
    expect(findButton(wrapper, "微信扫码登录")).toBeDefined();
  });

  it("网页登录刷新失败时提示失败且保持弹窗可用", async () => {
    vi.mocked(mocks.adapter!.openWebLogin!).mockResolvedValue(true);
    mocks.refresh.mockResolvedValue(null);
    const wrapper = mountDialog();
    await findButton(wrapper, "打开 网易云音乐 网页登录")!.trigger("click");
    await flushPromises();

    expect(mocks.toastError).toHaveBeenCalledWith("网易云音乐 登录失败，请重试");
    expect(wrapper.emitted("success")).toBeUndefined();
    expect(findButton(wrapper, "打开 网易云音乐 网页登录")!.attributes("disabled")).toBeUndefined();
  });

  it("手动 Cookie 登录直接保存适配器资料而不经过首次同步刷新", async () => {
    vi.mocked(mocks.adapter!.setCookie!).mockResolvedValue(true);
    vi.mocked(mocks.adapter!.fetchProfile).mockResolvedValue(profile);
    const wrapper = mountDialog();
    await fillCookie(wrapper);
    await findButton(wrapper, "确认")!.trigger("click");
    await flushPromises();

    expect(mocks.adapter!.setCookie).toHaveBeenCalledWith("key=value");
    expect(mocks.adapter!.fetchProfile).toHaveBeenCalledTimes(1);
    expect(mocks.setProfile).toHaveBeenCalledWith("netease", profile);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith("网易云音乐 登录成功：测试用户");
    expect(wrapper.emitted("success")).toHaveLength(1);
    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
  });

  it("拒绝无效 Cookie 时不请求资料也不清理现有账号", async () => {
    vi.mocked(mocks.adapter!.setCookie!).mockResolvedValue(false);
    const wrapper = mountDialog();
    await fillCookie(wrapper);
    await findButton(wrapper, "确认")!.trigger("click");
    await flushPromises();

    expect(mocks.adapter!.setCookie).toHaveBeenCalledWith("key=value");
    expect(mocks.adapter!.fetchProfile).not.toHaveBeenCalled();
    expect(mocks.setProfile).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith("Cookie 无效，请检查后重试");
    expect(wrapper.emitted("update:open")).toBeUndefined();
  });

  it("资料读取异常只提示失败而不清理陈旧的登录态", async () => {
    vi.mocked(mocks.adapter!.setCookie!).mockResolvedValue(true);
    vi.mocked(mocks.adapter!.fetchProfile).mockRejectedValue(new Error("network"));
    const wrapper = mountDialog();
    await fillCookie(wrapper);
    await findButton(wrapper, "确认")!.trigger("click");
    await flushPromises();

    expect(mocks.setProfile).not.toHaveBeenCalled();
    expect(mocks.adapter!.logout).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith("Cookie 无效，请检查后重试");
    expect(wrapper.emitted("update:open")).toBeUndefined();
  });

  it("资料为空时清理平台会话并忽略退出清理失败", async () => {
    vi.mocked(mocks.adapter!.setCookie!).mockResolvedValue(true);
    vi.mocked(mocks.adapter!.fetchProfile).mockResolvedValue(null);
    vi.mocked(mocks.adapter!.logout).mockRejectedValue(new Error("logout failed"));
    const wrapper = mountDialog();
    await fillCookie(wrapper);
    await findButton(wrapper, "确认")!.trigger("click");
    await flushPromises();

    expect(mocks.adapter!.logout).toHaveBeenCalledTimes(1);
    expect(mocks.invalidate).toHaveBeenCalledWith("netease");
    expect(mocks.setProfile).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith("Cookie 无效，请检查后重试");
  });

  it("扫码成功后刷新资料并关闭弹窗", async () => {
    mocks.adapter!.qrLogin = createQrAdapter();
    mocks.refresh.mockResolvedValue(profile);
    const wrapper = mountDialog("netease", true);
    await findButton(wrapper, "扫码登录")!.trigger("click");
    await wrapper.find(".qr-success").trigger("click");
    await flushPromises();

    expect(mocks.refresh).toHaveBeenCalledWith("netease");
    expect(wrapper.emitted("success")).toHaveLength(1);
    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
  });
});
