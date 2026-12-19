import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OnlineSurfaceAvailability,
  OnlineSurfaceState,
} from "@/platform/android/online/availability";

const mocks = vi.hoisted(() => ({
  availability: null as OnlineSurfaceAvailability | null,
  suppressUpsellCards: false,
  playPersonalFm: vi.fn(),
  loading: { close: vi.fn() },
  toast: {
    info: vi.fn(),
    warning: vi.fn(),
    success: vi.fn(),
    loading: vi.fn(),
  },
}));

vi.mock("vue-i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("vue-i18n")>();
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) };
});
vi.mock("@/stores/status", () => ({ useStatusStore: () => ({ fmMode: false }) }));
vi.mock("@/composables/useOnlineFeatures", () => ({
  useOnlineFeatures: () => ({
    availability: { value: { personalFm: mocks.availability } },
    suppressUpsellCards: { value: mocks.suppressUpsellCards },
  }),
}));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));
vi.mock("@/core/player", () => ({ playPersonalFm: mocks.playPersonalFm }));

import { useFmMode } from "./useFmMode";

/** 生成私人 FM 能力状态，真实登录校验由 availability 负责 */
const personalFm = (
  state: OnlineSurfaceState,
  providerPlatform?: OnlineSurfaceAvailability["providerPlatform"],
): OnlineSurfaceAvailability => {
  const result: OnlineSurfaceAvailability = {
    surface: "personalFm",
    state,
    selectedPlatform: "kugou",
    feature: "recommend",
    fallback: providerPlatform === "netease",
  };
  if (providerPlatform) {
    result.providerPlatform = providerPlatform;
    result.providerId = `official:${providerPlatform}`;
  }
  if (state === "loginRequired") result.loginPlatform = providerPlatform;
  return result;
};

beforeEach(() => {
  mocks.availability = personalFm("unavailable");
  mocks.suppressUpsellCards = false;
  mocks.playPersonalFm.mockResolvedValue(true);
  mocks.toast.loading.mockReturnValue(mocks.loading);
});

describe("私人 FM 入口的静默降级与反馈", () => {
  it("未接入平台没有 FM 提供方时保持静默，不弹 toast 也不调用播放器", async () => {
    mocks.availability = personalFm("unavailable", "kugou");
    const { enterFmMode } = useFmMode();
    await enterFmMode();

    expect(mocks.toast.warning).not.toHaveBeenCalled();
    expect(mocks.toast.info).not.toHaveBeenCalled();
    expect(mocks.toast.loading).not.toHaveBeenCalled();
    expect(mocks.playPersonalFm).not.toHaveBeenCalled();
  });

  it("仅真实网易云 FM 需要登录且未抑制引导时给出明确可操作提示", async () => {
    mocks.availability = personalFm("loginRequired", "netease");
    const { enterFmMode } = useFmMode();
    await enterFmMode();

    expect(mocks.toast.warning).toHaveBeenCalledExactlyOnceWith("player.fm.needLogin");
    expect(mocks.playPersonalFm).not.toHaveBeenCalled();
  });

  it("登录引导被抑制时不展示登录权益或引导提示", async () => {
    mocks.availability = personalFm("loginRequired", "netease");
    mocks.suppressUpsellCards = true;
    const { enterFmMode } = useFmMode();
    await enterFmMode();

    expect(mocks.toast.warning).not.toHaveBeenCalled();
    expect(mocks.playPersonalFm).not.toHaveBeenCalled();
  });

  it("网易云可用时正常进入 FM 并关闭加载状态", async () => {
    mocks.availability = personalFm("available", "netease");
    const { enterFmMode } = useFmMode();
    await enterFmMode();

    expect(mocks.toast.loading).toHaveBeenCalledExactlyOnceWith("player.fm.loading", {
      duration: 0,
    });
    expect(mocks.playPersonalFm).toHaveBeenCalledOnce();
    expect(mocks.toast.success).toHaveBeenCalledExactlyOnceWith("player.fm.entered");
    expect(mocks.loading.close).toHaveBeenCalledOnce();
  });

  it("咪咕官方公开 FM 能力可用时不要求登录即可进入", async () => {
    mocks.availability = personalFm("available", "migu");
    const { enterFmMode } = useFmMode();
    await enterFmMode();

    expect(mocks.toast.warning).not.toHaveBeenCalled();
    expect(mocks.playPersonalFm).toHaveBeenCalledOnce();
    expect(mocks.toast.success).toHaveBeenCalledExactlyOnceWith("player.fm.entered");
    expect(mocks.loading.close).toHaveBeenCalledOnce();
  });

  it("酷狗需要真实登录时给出登录提示而不是静默假装可用", async () => {
    mocks.availability = personalFm("loginRequired", "kugou");
    const { enterFmMode } = useFmMode();
    await enterFmMode();

    expect(mocks.toast.warning).toHaveBeenCalledExactlyOnceWith("player.fm.needLogin");
    expect(mocks.playPersonalFm).not.toHaveBeenCalled();
    expect(mocks.toast.loading).not.toHaveBeenCalled();
  });

  it("未接入 FM 的酷我即使异常返回登录状态也保持静默", async () => {
    mocks.availability = personalFm("loginRequired", "kuwo");
    const { enterFmMode } = useFmMode();
    await enterFmMode();

    expect(mocks.toast.warning).not.toHaveBeenCalled();
    expect(mocks.toast.loading).not.toHaveBeenCalled();
    expect(mocks.playPersonalFm).not.toHaveBeenCalled();
  });
});
