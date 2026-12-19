import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computed, effectScope, reactive, ref, type EffectScope } from "vue";
import type { Track } from "@shared/types/player";
import type {
  OnlineSurfaceAvailability,
  OnlineSurfaceState,
} from "@/platform/android/online/availability";

const mocks = vi.hoisted(() => ({
  user: { isLoggedIn: false, likedPlaylistTracks: [] } as {
    isLoggedIn: boolean;
    likedPlaylistTracks: Track[];
  },
  daily: null as OnlineSurfaceAvailability | null,
  ensureDailyRecommend: vi.fn(),
  callKugou: vi.fn(),
  callMigu: vi.fn(),
  kgSongsToTracks: vi.fn(),
  localTracks: vi.fn(),
  playFrom: vi.fn(),
  insertManyToQueue: vi.fn(),
  toastWarning: vi.fn(),
  toastSuccess: vi.fn(),
}));

/** 测试替身的能力对象不是响应式的，通过版本号手动触发重新计算 */
const availabilityRevision = ref(0);

vi.mock("vue-i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("vue-i18n")>();
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: Record<string, unknown>) =>
        params?.song ? `${key}:${params.song}` : key,
    }),
  };
});
vi.mock("@/stores/user", () => ({ useUserStore: () => mocks.user }));
vi.mock("@/stores/data", () => ({
  useDataStore: () => ({ ensureDailyRecommend: mocks.ensureDailyRecommend }),
}));
vi.mock("@/composables/useOnlineFeatures", () => ({
  useOnlineFeatures: () => ({
    availability: computed(() => {
      void availabilityRevision.value;
      return { dailyRecommend: mocks.daily, likedSongs: { state: "unavailable" } };
    }),
  }),
}));
vi.mock("@/composables/useCurrentPlatformAccount", () => ({
  useCurrentPlatformAccount: () => ({
    isLoggedIn: computed(() => mocks.user.isLoggedIn),
  }),
}));
vi.mock("@/composables/useToast", () => ({
  toast: { warning: mocks.toastWarning, success: mocks.toastSuccess },
}));
vi.mock("@/core/player", () => ({
  playFrom: mocks.playFrom,
  insertManyToQueue: mocks.insertManyToQueue,
}));
vi.mock("@/platform/android/online/kugou/api", () => ({ callKugou: mocks.callKugou }));
vi.mock("@/platform/android/online/migu/api", () => ({ callMigu: mocks.callMigu }));
vi.mock("@/utils/format/kugou", () => ({ kgSongsToTracks: mocks.kgSongsToTracks }));

const track = (id: string, source: Track["source"]): Track => ({ id, source, title: id }) as Track;

/** 生成每日推荐能力，可用时默认由网易云承接 */
const dailyRecommend = (
  selectedPlatform: OnlineSurfaceAvailability["selectedPlatform"],
  state: OnlineSurfaceState = "available",
  providerPlatform: OnlineSurfaceAvailability["providerPlatform"] = "netease",
): OnlineSurfaceAvailability => {
  const common = {
    surface: "dailyRecommend" as const,
    state,
    selectedPlatform,
    feature: "recommend" as const,
    fallback: selectedPlatform !== "netease",
  };
  if (state !== "available") return common;
  return {
    ...common,
    providerPlatform,
    providerId: providerPlatform ? `official:${providerPlatform}` : undefined,
  } as OnlineSurfaceAvailability;
};

let scopes: EffectScope[] = [];

/** 在独立作用域内创建每日推荐状态，测试结束停止其监听 */
const createDaily = async () => {
  vi.resetModules();
  const { useDailyRecommend } = await import("./useDailyRecommend");
  const scope = effectScope();
  scopes.push(scope);
  return scope.run(() => useDailyRecommend())!;
};

beforeEach(() => {
  mocks.user = reactive({ isLoggedIn: false, likedPlaylistTracks: [] });
  mocks.daily = dailyRecommend("netease");
  mocks.ensureDailyRecommend.mockResolvedValue([track("ne1", "netease")]);
  mocks.callKugou.mockResolvedValue({ status: 200, body: { songs: [{ id: "raw-k1" }] } });
  mocks.kgSongsToTracks.mockReturnValue([track("kg1", "kugou"), track("kg2", "kugou")]);
  mocks.callMigu.mockResolvedValue({
    status: 200,
    body: { tracks: [track("mg1", "migu"), track("mg2", "migu")] },
  });
  mocks.localTracks.mockResolvedValue({ success: false, data: [] });
  vi.stubGlobal("window", { api: { library: { getRandomTracks: mocks.localTracks } } });
  // 两个候选来源时从 daily 开始，保证测试不依赖随机分支
  vi.spyOn(Math, "random").mockReturnValue(0.99);
});

afterEach(() => {
  for (const scope of scopes) scope.stop();
  scopes = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("每日推荐的官方来源路由", () => {
  it("网易云可用时沿用 data store 的每日推荐缓存", async () => {
    mocks.ensureDailyRecommend.mockResolvedValue([
      track("ne1", "netease"),
      track("ne2", "netease"),
      track("ne3", "netease"),
    ]);
    const daily = await createDaily();
    await daily.load();

    expect(mocks.ensureDailyRecommend).toHaveBeenCalledOnce();
    expect(mocks.callMigu).not.toHaveBeenCalled();
    expect(mocks.callKugou).not.toHaveBeenCalled();
    expect(daily.hero.value?.kind).toBe("daily");
    expect(daily.previewTracks.value.map((item) => item.id)).toEqual(["ne3", "ne1", "ne2"]);
  });

  it("咪咕官方公开每日推荐在未登录时可用，不读取账号缓存也不冒用网易云", async () => {
    mocks.daily = dailyRecommend("migu", "available", "migu");
    const daily = await createDaily();
    await daily.load();

    expect(mocks.callMigu).toHaveBeenCalledExactlyOnceWith("recommend", { scene: "daily" });
    expect(mocks.callKugou).not.toHaveBeenCalled();
    expect(mocks.ensureDailyRecommend).not.toHaveBeenCalled();
    expect(daily.hero.value?.kind).toBe("daily");
    expect(daily.hero.value?.title).toBe("home.hero.daily.title:mg2");
    expect(daily.hero.value?.subtitle).toBe("home.hero.daily.publicSubtitle");
    expect(daily.previewTracks.value.map((item) => item.id)).toEqual(["mg2", "mg1"]);
    expect(daily.previewTracks.value.every((item) => item.source === "migu")).toBe(true);
  });

  it("酷狗可用时请求原生每日推荐并规范化曲目", async () => {
    mocks.daily = dailyRecommend("kugou", "available", "kugou");
    const daily = await createDaily();
    await daily.load();

    expect(mocks.callKugou).toHaveBeenCalledExactlyOnceWith("recommend", { scene: "daily" });
    expect(mocks.kgSongsToTracks).toHaveBeenCalledExactlyOnceWith([{ id: "raw-k1" }]);
    expect(mocks.callMigu).not.toHaveBeenCalled();
    expect(mocks.ensureDailyRecommend).not.toHaveBeenCalled();
    expect(daily.hero.value?.kind).toBe("daily");
    expect(daily.previewTracks.value.map((item) => item.id)).toEqual(["kg2", "kg1"]);
    expect(daily.hero.value?.subtitle).toBe("home.hero.daily.subtitle");
    expect(daily.previewTracks.value.every((item) => item.source === "kugou")).toBe(true);
  });

  it("咪咕返回非 200 时静默顺延，不调用其他平台官方接口冒充成功", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.daily = dailyRecommend("migu", "available", "migu");
    mocks.callMigu.mockResolvedValueOnce({ status: 401, body: { code: 401 } });
    const daily = await createDaily();
    await daily.load();

    expect(daily.loading.value).toBe(false);
    expect(daily.hero.value).toBeNull();
    expect(mocks.localTracks).toHaveBeenCalledOnce();
    expect(mocks.ensureDailyRecommend).not.toHaveBeenCalled();
    expect(mocks.callKugou).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      "[home] hero source daily failed:",
      expect.objectContaining({ message: "咪咕每日推荐返回异常状态：401" }),
    );
  });

  it("咪咕网络异常或空曲目时同样降级，不泄漏旧 hero", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.daily = dailyRecommend("migu", "available", "migu");
    mocks.callMigu.mockRejectedValueOnce(new Error("network down"));
    const daily = await createDaily();
    await daily.load();

    expect(daily.hero.value).toBeNull();
    expect(daily.loading.value).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      "[home] hero source daily failed:",
      expect.objectContaining({ message: "network down" }),
    );
    expect(mocks.ensureDailyRecommend).not.toHaveBeenCalled();

    mocks.callMigu.mockResolvedValueOnce({ status: 200, body: { tracks: [] } });
    await daily.load();
    expect(daily.hero.value).toBeNull();
    expect(mocks.callMigu).toHaveBeenCalledTimes(2);
  });

  it("酷狗未登录导致能力不可用时仅回落通用来源，不请求账号每日推荐", async () => {
    mocks.daily = dailyRecommend("kugou", "loginRequired");
    mocks.localTracks.mockResolvedValue({
      success: true,
      data: [track("local1", "local")],
    });
    const daily = await createDaily();
    await daily.load();

    expect(daily.hero.value?.kind).toBe("local");
    expect(daily.previewTracks.value.map((item) => item.id)).toEqual(["local1"]);
    expect(mocks.callKugou).not.toHaveBeenCalled();
    expect(mocks.callMigu).not.toHaveBeenCalled();
    expect(mocks.ensureDailyRecommend).not.toHaveBeenCalled();
  });

  it("酷狗真实拒绝后回落本地内容且不借用咪咕或网易云", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.daily = dailyRecommend("kugou", "available", "kugou");
    mocks.callKugou.mockResolvedValueOnce({ status: 403, body: { code: 403 } });
    mocks.localTracks.mockResolvedValue({
      success: true,
      data: [track("local1", "local")],
    });
    const daily = await createDaily();
    await daily.load();

    expect(daily.hero.value?.kind).toBe("local");
    expect(mocks.callKugou).toHaveBeenCalledOnce();
    expect(mocks.callMigu).not.toHaveBeenCalled();
    expect(mocks.ensureDailyRecommend).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      "[home] hero source daily failed:",
      expect.objectContaining({ message: "酷狗每日推荐返回异常状态：403" }),
    );
  });
});
