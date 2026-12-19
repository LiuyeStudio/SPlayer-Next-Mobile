import type { CoverItem } from "@/types/artist";
import type { Platform } from "@shared/types/platform";
import { useUserStore } from "@/stores/user";
import {
  fetchRecommendPlaylists,
  fetchRadarPlaylists,
  fetchArtists,
  fetchNewAlbums,
} from "@/apis/recommend/netease";
import { callKuwo } from "@/platform/android/online/kuwo/api";
import { callMigu } from "@/platform/android/online/migu/api";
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
 * 读取接口字段中的非空文本
 * @param value - 接口原始字段
 * @returns 去除首尾空白的文本，缺失时为空串
 */
const readText = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() : "";

/**
 * 读取接口字段中的计数
 * @param value - 接口原始计数，可能是数字或数字文本
 * @returns 有限的非负整数，无法识别时为 0
 */
const readCount = (value: unknown): number => {
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? Math.trunc(count) : 0;
};

/**
 * 将酷我首页官方歌单卡片转为通用封面卡片
 * @param raw - 酷我接口原始卡片
 * @returns 可导航的封面卡片，缺少有效 id 或标题时为 null
 */
const toKuwoPlaylistItem = (raw: unknown): CoverItem | null => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const card = raw as Record<string, unknown>;
  const id = readText(card.id);
  const title = readText(card.name);
  if (!id || !title) return null;
  const cover = [card.img, card.img500, card.img300, card.img700].map(readText).find(Boolean);
  const owner = readText(card.uname) || readText(card.userName);
  return {
    id,
    title,
    ...(cover ? { cover } : {}),
    ...(owner ? { subtitle: owner } : {}),
    trackCount: readCount(card.total),
  };
};

/**
 * 拉取酷我官方匿名首页推荐歌单
 * @returns 可打开的推荐歌单卡片
 */
const fetchKuwoHomePlaylists = async (): Promise<CoverItem[]> => {
  const response = await callKuwo("recommend", { scene: "home" });
  if (response.status !== 200) {
    throw new Error(`酷我首页推荐歌曲返回异常状态：${response.status}`);
  }
  const playlists = response.body.playlists;
  if (!Array.isArray(playlists)) return [];
  return playlists.map(toKuwoPlaylistItem).filter((item): item is CoverItem => item !== null);
};

/**
 * 将咪咕官方推荐歌单转为通用封面卡片
 * @param raw - 咪咕规范化歌单
 * @returns 可导航的封面卡片，缺少有效 id 或标题时为 null
 */
const toMiguPlaylistItem = (raw: unknown): CoverItem | null => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const card = raw as Record<string, unknown>;
  const id = readText(card.id);
  const title = readText(card.name);
  if (!id || !title) return null;
  const cover = readText(card.cover);
  const owner = readText(card.creatorName) || readText(card.creator);
  return {
    id,
    title,
    ...(cover ? { cover } : {}),
    ...(owner ? { subtitle: owner } : {}),
    trackCount: readCount(card.total),
  };
};

/**
 * 拉取咪咕官方公开首页推荐歌单
 * @returns 可打开的推荐歌单卡片
 */
const fetchMiguHomePlaylists = async (): Promise<CoverItem[]> => {
  const response = await callMigu("recommend", { scene: "home" });
  if (response.status !== 200) {
    throw new Error(`咪咕首页推荐歌单返回异常状态：${response.status}`);
  }
  const playlists = response.body.playlists;
  if (!Array.isArray(playlists)) return [];
  return playlists.map(toMiguPlaylistItem).filter((item): item is CoverItem => item !== null);
};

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
    if (discover.value.state !== "available" || !providerPlatform) {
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
    if (providerPlatform === "netease") {
      [recommend, radar, artistList, albums] = await Promise.all([
        safe("recommend playlists", fetchRecommendPlaylists(withPersonalization)),
        withPersonalization
          ? safe("radar playlists", fetchRadarPlaylists())
          : Promise.resolve<CoverItem[]>([]),
        safe("artists", fetchArtists()),
        safe("new albums", fetchNewAlbums()),
      ]);
    } else if (providerPlatform === "kuwo") {
      recommend = await safe("kuwo recommend playlists", fetchKuwoHomePlaylists());
    } else if (providerPlatform === "migu") {
      recommend = await safe("migu recommend playlists", fetchMiguHomePlaylists());
    }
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
