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

describe("每日推荐的来源路由", () => {
  it("网易云可用时沿用 data store 的每日推荐缓存", async () => {
    mocks.ensureDailyRecommend.mockResolvedValue([
      track("ne1", "netease"),
      track("ne2", "netease"),
      track("ne3", "netease"),
    ]);
    const daily = await createDaily();
    await daily.load();

    expect(mocks.ensureDailyRecommend).toHaveBeenCalledOnce();
    expect(mocks.localTracks).not.toHaveBeenCalled();
    expect(daily.hero.value?.kind).toBe("daily");
    expect(daily.previewTracks.value.map((item) => item.id)).toEqual(["ne3", "ne1", "ne2"]);
  });

  it.each(["kugou", "migu"] as const)(
    "%s 即使被确认可用，也不调用内置推荐或把其数据当作每日推荐",
    async (platform) => {
      mocks.daily = dailyRecommend(platform, "available", platform);
      mocks.localTracks.mockResolvedValue({
        success: true,
        data: [track("local1", "local")],
      });
      const daily = await createDaily();
      await daily.load();

      expect(mocks.ensureDailyRecommend).not.toHaveBeenCalled();
      expect(daily.hero.value?.kind).toBe("local");
      expect(daily.previewTracks.value.map((item) => item.id)).toEqual(["local1"]);
    },
  );

  it("只有网易云提供方时，其失败可降级到本地内容且不残留旧 hero", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.ensureDailyRecommend.mockRejectedValueOnce(new Error("network down"));
    mocks.localTracks.mockResolvedValue({
      success: true,
      data: [track("local1", "local")],
    });
    const daily = await createDaily();
    await daily.load();

    expect(daily.hero.value?.kind).toBe("local");
    expect(mocks.ensureDailyRecommend).toHaveBeenCalledOnce();
    expect(mocks.localTracks).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      "[home] hero source daily failed:",
      expect.objectContaining({ message: "network down" }),
    );
  });

  it("网易云不可用时不调用 data store，仅展示通用来源", async () => {
    mocks.daily = dailyRecommend("netease", "loginRequired");
    mocks.localTracks.mockResolvedValue({
      success: true,
      data: [track("local1", "local")],
    });
    const daily = await createDaily();
    await daily.load();

    expect(daily.hero.value?.kind).toBe("local");
    expect(mocks.ensureDailyRecommend).not.toHaveBeenCalled();
  });

  it("在线推荐与本地曲库均为空时明确结束加载且 hero 为空", async () => {
    mocks.ensureDailyRecommend.mockResolvedValueOnce([]);
    const daily = await createDaily();
    await daily.load();

    expect(daily.loading.value).toBe(false);
    expect(daily.hero.value).toBeNull();
    expect(daily.previewTracks.value).toEqual([]);
    expect(mocks.ensureDailyRecommend).toHaveBeenCalledOnce();
    expect(mocks.localTracks).toHaveBeenCalledOnce();
  });
});
