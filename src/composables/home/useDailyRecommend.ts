import type { Track } from "@shared/types/player";
import type { KGSong } from "@shared/types/platform/kugou";
import { useUserStore } from "@/stores/user";
import { useDataStore } from "@/stores/data";
import { useOnlineFeatures } from "@/composables/useOnlineFeatures";
import { useCurrentPlatformAccount } from "@/composables/useCurrentPlatformAccount";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";
import { resolveTrackCover } from "@shared/utils/track";
import { callKugou } from "@/platform/android/online/kugou/api";
import { callMigu } from "@/platform/android/online/migu/api";
import { kgSongsToTracks } from "@/utils/format/kugou";

/** hero 源类型 */
type HeroKind = "daily" | "liked" | "local";

/** hero 渲染内容 */
export interface HeroContent {
  kind: HeroKind;
  /** 角标文案 */
  tag: string;
  /** 主标题 */
  title: string;
  /** 副标题 */
  subtitle: string;
  /** 封面 */
  cover?: string;
}

/** 选中的来源：曲目 + 代表曲目下标 */
interface HeroSource {
  kind: HeroKind;
  /** 代表曲目下标：决定封面、daily 标题歌名、立即播放的起点 */
  featuredIndex: number;
  tracks: Track[];
}

/** 本地曲库随机取曲数 */
const LOCAL_RANDOM_LIMIT = 50;

/** hero 队列预览展示曲目数 */
const HERO_PREVIEW_COUNT = 4;

/** 随机下标 */
const randomIndex = (length: number): number => Math.floor(Math.random() * length);

/** 曲目组装成来源，空则返回 null */
const toSource = (kind: HeroKind, tracks: Track[]): HeroSource | null =>
  tracks.length > 0 ? { kind, featuredIndex: randomIndex(tracks.length), tracks } : null;

/**
 * 拉取酷狗每日推荐歌曲
 * @returns 统一曲目列表，接口异常由调用方降级处理
 */
const fetchKugouDailyTracks = async (): Promise<Track[]> => {
  const response = await callKugou("recommend", { scene: "daily" });
  if (response.status !== 200) {
    throw new Error(`酷狗每日推荐返回异常状态：${response.status}`);
  }
  return kgSongsToTracks(
    Array.isArray(response.body.songs) ? (response.body.songs as KGSong[]) : [],
  );
};

/**
 * 拉取咪咕官方公开每日推荐歌曲
 * @returns 统一曲目列表，接口异常由调用方降级处理
 */
const fetchMiguDailyTracks = async (): Promise<Track[]> => {
  const response = await callMigu("recommend", { scene: "daily" });
  if (response.status !== 200) {
    throw new Error(`咪咕每日推荐返回异常状态：${response.status}`);
  }
  return Array.isArray(response.body.tracks) ? (response.body.tracks as Track[]) : [];
};

/**
 * 首页 hero「每日推荐」
 *
 * 来源：所选平台真实可用的每日推荐 / 我喜欢的音乐 / 本地曲库随机
 * 每次进首页随机选一种展示，该来源无内容则顺延下一种。
 * 网易云每日推荐由 data store 按天缓存；其他平台仅在 availability 确认可承接时调用真实接口，
 * 失败时静默顺延到下一种来源
 */
export const useDailyRecommend = () => {
  const { t } = useI18n();
  const user = useUserStore();
  const data = useDataStore();
  const { availability } = useOnlineFeatures();
  const account = useCurrentPlatformAccount();

  /** 当前实际承接每日推荐的平台，未可用时为空 */
  const dailyProvider = computed(() =>
    availability.value.dailyRecommend.state === "available"
      ? availability.value.dailyRecommend.providerPlatform
      : undefined,
  );
  /** 酷狗原生每日推荐仅在路由解析到酷狗且真实登录时可用 */
  const canUseKugouDaily = computed(() => dailyProvider.value === "kugou");
  /** 咪咕官方公开每日推荐不依赖账号登录 */
  const canUseMiguDaily = computed(() => dailyProvider.value === "migu");
  /** 当前是否有任一路由可承接每日推荐 */
  const canUseDaily = computed(
    () => dailyProvider.value === "netease" || canUseKugouDaily.value || canUseMiguDaily.value,
  );

  const slide = shallowRef<HeroSource | null>(null);
  const loading = ref(true);
  let loadVersion = 0;

  /** 当前展示内容 */
  const hero = computed<HeroContent | null>(() => {
    const current = slide.value;
    if (!current) return null;
    const featured = current.tracks[current.featuredIndex];
    return {
      kind: current.kind,
      tag: t(`home.hero.${current.kind}.tag`),
      title: t(`home.hero.${current.kind}.title`, { song: featured?.title ?? "" }),
      subtitle: t(
        current.kind === "daily" && dailyProvider.value === "migu"
          ? "home.hero.daily.publicSubtitle"
          : `home.hero.${current.kind}.subtitle`,
        { count: current.tracks.length },
      ),
      cover: resolveTrackCover(featured),
    };
  });

  /** hero 队列预览曲目：从代表曲目（封面/标题所示那首）起，截取展示数 */
  const previewTracks = computed<Track[]>(() => {
    const current = slide.value;
    if (!current) return [];
    return Array.from(
      { length: Math.min(HERO_PREVIEW_COUNT, current.tracks.length) },
      (_, index) => current.tracks[(current.featuredIndex + index) % current.tracks.length],
    );
  });

  /** 构建单个来源，失败返回 null */
  const tryBuild = async (kind: HeroKind): Promise<HeroSource | null> => {
    try {
      if (kind === "daily") {
        const provider = dailyProvider.value;
        if (canUseKugouDaily.value) {
          const nativeTracks = await fetchKugouDailyTracks();
          if (nativeTracks.length > 0) return toSource("daily", nativeTracks);
        }
        if (canUseMiguDaily.value) {
          return toSource("daily", await fetchMiguDailyTracks());
        }
        if (provider === "netease") {
          return toSource("daily", await data.ensureDailyRecommend());
        }
        return null;
      }
      if (kind === "liked") return toSource("liked", [...user.likedPlaylistTracks]);
      const res = await window.api.library.getRandomTracks(LOCAL_RANDOM_LIMIT);
      return toSource("local", res.success ? (res.data ?? []) : []);
    } catch (error) {
      console.warn(`[home] hero source ${kind} failed:`, error);
      return null;
    }
  };

  /** 随机来源展示，仅纳入当前可用的在线来源，无内容则顺延下一种 */
  const load = async (): Promise<void> => {
    const version = ++loadVersion;
    loading.value = true;
    slide.value = null;
    const kinds: HeroKind[] = ["local"];
    if (canUseDaily.value) kinds.push("daily");
    if (
      availability.value.likedSongs.state === "available" &&
      user.likedPlaylistTracks.length > 0
    ) {
      kinds.push("liked");
    }
    const start = randomIndex(kinds.length);
    for (let offset = 0; offset < kinds.length; offset++) {
      const built = await tryBuild(kinds[(start + offset) % kinds.length]);
      if (version !== loadVersion) return;
      if (built) {
        slide.value = built;
        break;
      }
    }
    loading.value = false;
  };

  // 平台偏好、登录态或兜底变化时重新选择来源，避免残留上一平台的推荐
  watch(
    [
      () => availability.value.dailyRecommend.state,
      () => availability.value.dailyRecommend.selectedPlatform,
      () => availability.value.dailyRecommend.providerPlatform,
      () => availability.value.likedSongs.state,
      () => account.isLoggedIn.value,
      () => user.likedPlaylistTracks.length,
    ],
    () => {
      void load();
    },
  );

  /** 立即播放：从代表曲目起播整组 */
  const playAll = async (): Promise<void> => {
    const current = slide.value;
    if (!current || current.tracks.length === 0) {
      toast.warning(t("home.hero.empty"));
      return;
    }
    await player.playFrom(current.tracks, { startIndex: current.featuredIndex });
  };

  /** 添加到队列：整组插入当前曲目之后 */
  const addToQueue = (): void => {
    const current = slide.value;
    if (!current || current.tracks.length === 0) {
      toast.warning(t("home.hero.empty"));
      return;
    }
    const added = player.insertManyToQueue(current.tracks);
    if (added > 0) toast.success(t("home.hero.added", { count: added }));
  };

  return { hero, loading, previewTracks, playAll, addToQueue, load };
};
