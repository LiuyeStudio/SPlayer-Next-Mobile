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

/** 带封面的曲目 */
const withCover = (id: string, cover: string, source: Track["source"] = "local"): Track =>
  ({ ...track(id, source), cover }) as Track;

/** 可控 decode 的图片替身 */
interface FakeImage {
  src: string;
  decoding: string;
  decode: ReturnType<typeof vi.fn>;
}

let images: FakeImage[] = [];

/**
 * 用可控 decode 的替身替换全局 Image
 * @param decode - 按图片实例返回解码结果
 */
const stubImages = (decode: (image: FakeImage) => Promise<void>): void => {
  images = [];
  class ImageStub {
    src = "";
    decoding = "";
    decode = vi.fn(() => decode(this));
    constructor() {
      images.push(this);
    }
  }
  vi.stubGlobal("Image", ImageStub);
};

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
  images = [];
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

describe("每日推荐 hero 封面预热", () => {
  const localCover = "https://localhost/_capacitor_file_/covers/hero.jpg";
  const otherCover = "https://localhost/_capacitor_file_/covers/other.jpg";

  it("本地 hero 封面解码完成后才展示且 loading 正常结束", async () => {
    mocks.daily = dailyRecommend("netease", "loginRequired");
    mocks.localTracks.mockResolvedValue({
      success: true,
      data: [withCover("local1", localCover)],
    });
    let finish!: () => void;
    stubImages(() => new Promise<void>((resolve) => (finish = resolve)));
    const daily = await createDaily();
    const loading = daily.load();

    await vi.waitFor(() => expect(images).toHaveLength(1));
    expect(images[0].src).toBe(localCover);
    expect(images[0].decoding).toBe("async");
    expect(images[0].decode).toHaveBeenCalledOnce();
    expect(daily.hero.value).toBeNull();
    expect(daily.loading.value).toBe(true);

    finish();
    await loading;
    expect(daily.hero.value?.kind).toBe("local");
    expect(daily.hero.value?.cover).toBe(localCover);
    expect(daily.loading.value).toBe(false);
  });

  it("本地封面解码失败时降级展示，不让 loading 卡住", async () => {
    mocks.daily = dailyRecommend("netease", "loginRequired");
    mocks.localTracks.mockResolvedValue({
      success: true,
      data: [withCover("local1", localCover)],
    });
    stubImages(() => Promise.reject(new Error("decode failed")));
    const daily = await createDaily();

    await daily.load();

    expect(daily.hero.value?.cover).toBe(localCover);
    expect(daily.loading.value).toBe(false);
    expect(images).toHaveLength(1);
  });

  it("在线每日推荐的远程封面不等待预热，保持挂载后按需加载", async () => {
    const remoteCover = "https://p1.music.126.net/hero.jpg";
    mocks.ensureDailyRecommend.mockResolvedValue([withCover("ne1", remoteCover, "netease")]);
    stubImages(() => Promise.resolve());
    const daily = await createDaily();

    await daily.load();

    expect(daily.hero.value?.kind).toBe("daily");
    expect(daily.hero.value?.cover).toBe(remoteCover);
    expect(daily.loading.value).toBe(false);
    expect(images).toHaveLength(0);
  });

  it("新一轮加载取消上一轮预热，过期解码不覆盖新 hero", async () => {
    mocks.daily = dailyRecommend("netease", "loginRequired");
    mocks.localTracks
      .mockResolvedValueOnce({ success: true, data: [withCover("local1", localCover)] })
      .mockResolvedValueOnce({ success: true, data: [withCover("local2", otherCover)] });
    const resolvers = new Map<string, () => void>();
    stubImages((image) => new Promise<void>((resolve) => resolvers.set(image.src, resolve)));
    const daily = await createDaily();

    const first = daily.load();
    await vi.waitFor(() => expect(images).toHaveLength(1));
    const second = daily.load();
    // 新加载开始时同步取消上一张仍在解码的封面
    expect(images[0].src).toBe("");
    await vi.waitFor(() => expect(images).toHaveLength(2));
    expect(images[1].src).toBe(otherCover);

    resolvers.get(otherCover)?.();
    await second;
    expect(daily.hero.value?.cover).toBe(otherCover);
    expect(daily.loading.value).toBe(false);

    // 旧请求即使解码完成也不能发布或写入已解码缓存
    resolvers.get(localCover)?.();
    await first;
    expect(daily.hero.value?.cover).toBe(otherCover);
    expect(daily.loading.value).toBe(false);
    expect(images).toHaveLength(2);
  });

  it("同一本地封面再次命中时复用已解码结果，不重复解码", async () => {
    mocks.daily = dailyRecommend("netease", "loginRequired");
    mocks.localTracks.mockResolvedValue({
      success: true,
      data: [withCover("local1", localCover)],
    });
    stubImages(() => Promise.resolve());
    const daily = await createDaily();

    await daily.load();
    await daily.load();

    expect(daily.hero.value?.cover).toBe(localCover);
    expect(images).toHaveLength(1);
    expect(images[0].decode).toHaveBeenCalledOnce();
  });
});
