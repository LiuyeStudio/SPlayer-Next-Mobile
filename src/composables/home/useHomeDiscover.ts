import type { CoverItem } from "@/types/artist";
import type { Platform } from "@shared/types/platform";
import { useUserStore } from "@/stores/user";
import {
  fetchRecommendPlaylists,
  fetchRadarPlaylists,
  fetchArtists,
  fetchNewAlbums,
} from "@/apis/recommend/netease";
import { useOnlineFeatures } from "@/composables/useOnlineFeatures";

/** 首页推荐内容缓存有效期 */
const CACHE_TTL = 30 * 60 * 1000;

/** 首页推荐内容缓存 */
interface DiscoverCache {
  at: number;
  /** 本次内容是否包含网易云个性化推荐 */
  personalized: boolean;
  /** 内容对应的平台选择，避免切换平台后复用上一平台的标题与内容 */
  selectedPlatform: string;
  /** 实际承接推荐内容的平台，决定卡片详情页的来源 */
  providerPlatform: Platform;
  recommend: CoverItem[];
  radar: CoverItem[];
  artists: CoverItem[];
  albums: CoverItem[];
}

/** 模块级缓存，跨页面 / 重新挂载复用 */
let cache: DiscoverCache | null = null;

/** 包裹拉取：失败记日志并回退空数组，单区块失败不影响整体 */
const safe = (label: string, task: Promise<CoverItem[]>): Promise<CoverItem[]> =>
  task.catch((error) => {
    console.warn(`[home] ${label} failed:`, error);
    return [];
  });

/**
 * 首页推荐内容
 *
 * 聚合「推荐歌单 / 雷达 / 歌手 / 新碟」四个区块，统一拉取与缓存
 * 命中缓存（30 分钟内、登录态一致）直接复用，避免重新挂载首页时重复请求
 */
export const useHomeDiscover = () => {
  const { t } = useI18n();
  const user = useUserStore();
  const { availability } = useOnlineFeatures();
  const discover = computed(() => availability.value.homeDiscover);
  /** 仅当用户实际选择网易云且已登录时才展示个性化推荐 */
  const personalized = computed(
    () =>
      discover.value.providerPlatform === "netease" &&
      discover.value.selectedPlatform === "netease" &&
      user.isLoggedIn,
  );
  let loadVersion = 0;
  /** 当前展示卡片所属的平台，用于打开对应平台的歌单详情 */
  const recommendSource = ref<Platform>("netease");

  /** 推荐歌单 / 专属歌单 */
  const recommendPlaylists = shallowRef<CoverItem[]>([]);
  /** 雷达歌单 */
  const radarPlaylists = shallowRef<CoverItem[]>([]);
  /** 歌手推荐 */
  const artists = shallowRef<CoverItem[]>([]);
  /** 新碟上架 */
  const newAlbums = shallowRef<CoverItem[]>([]);

  /** 推荐歌单标题 */
  const recommendTitle = computed(() =>
    personalized.value ? t("home.recommend.title") : t("home.recommend.titleGuest"),
  );
  /** 推荐歌单副标题 */
  const recommendSubtitle = computed(() =>
    personalized.value ? t("home.recommend.subtitle") : t("home.recommend.subtitleGuest"),
  );

  /** 用缓存填充各区块 */
  const apply = (data: DiscoverCache): void => {
    recommendSource.value = data.providerPlatform;
    recommendPlaylists.value = data.recommend;
    radarPlaylists.value = data.radar;
    artists.value = data.artists;
    newAlbums.value = data.albums;
  };

  /** 清空当前推荐内容，避免切换平台后残留上一平台卡片 */
  const clearContent = (): void => {
    recommendPlaylists.value = [];
    radarPlaylists.value = [];
    artists.value = [];
    newAlbums.value = [];
  };

  /** 拉取首页推荐内容 */
  const load = async (): Promise<void> => {
    const requestVersion = ++loadVersion;
    const providerPlatform = discover.value.providerPlatform;
    if (discover.value.state !== "available" || providerPlatform !== "netease") {
      clearContent();
      return;
    }
    const withPersonalization = personalized.value;
    const selectedPlatform = discover.value.selectedPlatform;
    if (
      cache &&
      cache.personalized === withPersonalization &&
      cache.selectedPlatform === selectedPlatform &&
      cache.providerPlatform === providerPlatform &&
      Date.now() - cache.at < CACHE_TTL
    ) {
      apply(cache);
      return;
    }
    let recommend: CoverItem[] = [];
    let radar: CoverItem[] = [];
    let artistList: CoverItem[] = [];
    let albums: CoverItem[] = [];
    [recommend, radar, artistList, albums] = await Promise.all([
      safe("recommend playlists", fetchRecommendPlaylists(withPersonalization)),
      withPersonalization
        ? safe("radar playlists", fetchRadarPlaylists())
        : Promise.resolve<CoverItem[]>([]),
      safe("artists", fetchArtists()),
      safe("new albums", fetchNewAlbums()),
    ]);
    if (requestVersion !== loadVersion) return;
    cache = {
      at: Date.now(),
      personalized: withPersonalization,
      selectedPlatform,
      providerPlatform,
      recommend,
      radar,
      artists: artistList,
      albums,
    };
    apply(cache);
  };

  // 平台偏好、账号或回退状态变化时立即切换展示，不让旧请求覆盖新结果
  watch(
    [
      () => discover.value.state,
      () => discover.value.selectedPlatform,
      () => discover.value.providerPlatform,
      () => user.isLoggedIn,
    ],
    () => {
      void load();
    },
  );

  return {
    recommendSource,
    recommendPlaylists,
    recommendTitle,
    recommendSubtitle,
    radarPlaylists,
    artists,
    newAlbums,
    load,
  };
};
