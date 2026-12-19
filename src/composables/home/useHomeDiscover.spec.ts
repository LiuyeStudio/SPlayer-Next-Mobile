import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, reactive, ref, type EffectScope } from "vue";
import type { CoverItem } from "@/types/artist";
import type {
  OnlineSurfaceAvailability,
  OnlineSurfaceState,
} from "@/platform/android/online/availability";

const mocks = vi.hoisted(() => ({
  user: { isLoggedIn: false } as { isLoggedIn: boolean },
  availability: null as OnlineSurfaceAvailability | null,
  fetchRecommendPlaylists: vi.fn(),
  fetchRadarPlaylists: vi.fn(),
  fetchArtists: vi.fn(),
  fetchNewAlbums: vi.fn(),
}));
/** 模拟在线能力随偏好更新，非响应式的测试替身靠版本号触发重新计算 */
const availabilityRevision = ref(0);

vi.mock("vue-i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("vue-i18n")>();
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) };
});
vi.mock("@/stores/user", () => ({ useUserStore: () => mocks.user }));
vi.mock("@/composables/useOnlineFeatures", async () => {
  const { computed } = await import("vue");
  return {
    useOnlineFeatures: () => ({
      availability: computed(() => {
        void availabilityRevision.value;
        return { homeDiscover: mocks.availability };
      }),
    }),
  };
});
vi.mock("@/apis/recommend/netease", () => ({
  fetchRecommendPlaylists: mocks.fetchRecommendPlaylists,
  fetchRadarPlaylists: mocks.fetchRadarPlaylists,
  fetchArtists: mocks.fetchArtists,
  fetchNewAlbums: mocks.fetchNewAlbums,
}));

const cover = (id: string): CoverItem[] => [{ id, title: id, cover: "", trackCount: 0 }];

let scopes: EffectScope[] = [];

/** 在独立作用域内创建推荐的响应式状态，测试结束可完整停止监听 */
const createDiscover = async () => {
  vi.resetModules();
  const { useHomeDiscover } = await import("./useHomeDiscover");
  const scope = effectScope();
  scopes.push(scope);
  return scope.run(() => useHomeDiscover())!;
};

/** 生成首页推荐能力，默认选中平台为网易云 */
const homeDiscover = (
  selectedPlatform: OnlineSurfaceAvailability["selectedPlatform"],
  state: OnlineSurfaceState = "available",
  providerPlatform: OnlineSurfaceAvailability["providerPlatform"] = "netease",
): OnlineSurfaceAvailability => {
  const common = {
    surface: "homeDiscover" as const,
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

beforeEach(() => {
  mocks.user = reactive({ isLoggedIn: false });
  mocks.availability = homeDiscover("netease");
  mocks.fetchRecommendPlaylists.mockImplementation(async (personalized: boolean) =>
    cover(personalized ? "personalized" : "public"),
  );
  mocks.fetchRadarPlaylists.mockResolvedValue(cover("radar"));
  mocks.fetchArtists.mockResolvedValue(cover("artist"));
  mocks.fetchNewAlbums.mockResolvedValue(cover("album"));
});

afterEach(() => {
  for (const scope of scopes) scope.stop();
  scopes = [];
});

describe("首页推荐的真实加载与缓存", () => {
  it("网易云已登录时加载真实个性化推荐与雷达", async () => {
    mocks.user.isLoggedIn = true;
    const discover = await createDiscover();
    await discover.load();

    expect(mocks.fetchRecommendPlaylists).toHaveBeenCalledExactlyOnceWith(true);
    expect(mocks.fetchRadarPlaylists).toHaveBeenCalledOnce();
    expect(discover.recommendTitle.value).toBe("home.recommend.title");
    expect(discover.recommendSubtitle.value).toBe("home.recommend.subtitle");
    expect(discover.recommendPlaylists.value).toMatchObject([{ id: "personalized" }]);
    expect(discover.radarPlaylists.value).toMatchObject([{ id: "radar" }]);
    expect(discover.artists.value).toMatchObject([{ id: "artist" }]);
    expect(discover.newAlbums.value).toMatchObject([{ id: "album" }]);
  });

  it("网易云未登录时仍展示公开推荐与通用内容，不请求雷达", async () => {
    const discover = await createDiscover();
    await discover.load();

    expect(mocks.fetchRecommendPlaylists).toHaveBeenCalledExactlyOnceWith(false);
    expect(mocks.fetchRadarPlaylists).not.toHaveBeenCalled();
    expect(discover.recommendTitle.value).toBe("home.recommend.titleGuest");
    expect(discover.recommendSubtitle.value).toBe("home.recommend.subtitleGuest");
    expect(discover.recommendPlaylists.value).toMatchObject([{ id: "public" }]);
    expect(discover.radarPlaylists.value).toEqual([]);
    expect(discover.artists.value).toHaveLength(1);
    expect(discover.newAlbums.value).toHaveLength(1);
  });

  it.each(["kuwo", "migu"] as const)(
    "%s 即使确认可用且网易云已登录，也不调用任何内置推荐接口",
    async (platform) => {
      mocks.user.isLoggedIn = true;
      mocks.availability = homeDiscover(platform, "available", platform);
      const discover = await createDiscover();
      await discover.load();

      expect(mocks.fetchRecommendPlaylists).not.toHaveBeenCalled();
      expect(mocks.fetchRadarPlaylists).not.toHaveBeenCalled();
      expect(mocks.fetchArtists).not.toHaveBeenCalled();
      expect(mocks.fetchNewAlbums).not.toHaveBeenCalled();
      expect(discover.recommendPlaylists.value).toEqual([]);
      expect(discover.radarPlaylists.value).toEqual([]);
      expect(discover.artists.value).toEqual([]);
      expect(discover.newAlbums.value).toEqual([]);
    },
  );

  it("从网易云切到缺乏提供方的平台时清除旧卡片且不重新请求", async () => {
    mocks.user.isLoggedIn = true;
    const discover = await createDiscover();
    await discover.load();
    expect(discover.recommendPlaylists.value).toMatchObject([{ id: "personalized" }]);
    expect(discover.radarPlaylists.value).toMatchObject([{ id: "radar" }]);

    mocks.availability = homeDiscover("kuwo", "available", "kuwo");
    availabilityRevision.value += 1;
    await nextTick();
    await vi.waitFor(() => expect(discover.recommendPlaylists.value).toEqual([]));
    expect(discover.radarPlaylists.value).toEqual([]);
    expect(discover.artists.value).toEqual([]);
    expect(discover.newAlbums.value).toEqual([]);
    expect(mocks.fetchRecommendPlaylists).toHaveBeenCalledTimes(1);
    expect(mocks.fetchRadarPlaylists).toHaveBeenCalledTimes(1);
  });

  it("相同条件下的缓存命中不重复请求，登录后不复用游客缓存", async () => {
    const discover = await createDiscover();
    await discover.load();
    await discover.load();
    expect(mocks.fetchRecommendPlaylists).toHaveBeenCalledTimes(1);

    mocks.user.isLoggedIn = true;
    await nextTick();
    await vi.waitFor(() => expect(mocks.fetchRadarPlaylists).toHaveBeenCalled());
    await vi.waitFor(() => expect(discover.recommendTitle.value).toBe("home.recommend.title"));
    expect(mocks.fetchRecommendPlaylists).toHaveBeenLastCalledWith(true);
    expect(discover.recommendPlaylists.value).toMatchObject([{ id: "personalized" }]);
    expect(discover.radarPlaylists.value).toMatchObject([{ id: "radar" }]);
  });

  it("能力不可用时清空旧内容且不静默伪装成功", async () => {
    mocks.availability = homeDiscover("qqmusic", "unavailable");
    const discover = await createDiscover();
    await discover.load();

    expect(mocks.fetchRecommendPlaylists).not.toHaveBeenCalled();
    expect(mocks.fetchArtists).not.toHaveBeenCalled();
    expect(discover.recommendPlaylists.value).toEqual([]);
    expect(discover.radarPlaylists.value).toEqual([]);
  });
});
