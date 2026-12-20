import type { Track } from "@shared/types/player";
import { useUserStore } from "@/stores/user";
import { useDataStore } from "@/stores/data";
import { useOnlineFeatures } from "@/composables/useOnlineFeatures";
import { useCurrentPlatformAccount } from "@/composables/useCurrentPlatformAccount";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";
import { resolveTrackCover } from "@shared/utils/track";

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

/** 已解码的本地 hero 封面上限，超出后淘汰最早记录 */
const DECODED_COVER_LIMIT = 12;

/** 已成功解码的本地封面地址，重新命中时跳过重复解码 */
const decodedCovers = new Set<string>();

/** 进行中的封面预热任务，用于在新加载开始时取消过期请求 */
let pendingCover: HTMLImageElement | null = null;

/** 随机下标 */
const randomIndex = (length: number): number => Math.floor(Math.random() * length);

/**
 * 判断封面是否来自本机文件，外部地址沿用挂载后的按需加载
 * @param url - 可渲染的封面地址
 * @returns 本地可预热时为 true
 */
const isLocalCover = (url: string): boolean =>
  url.includes("/_capacitor_file_") || /^(file|blob|data):/i.test(url);

/**
 * 取消尚未完成的封面预热，避免过期请求继续占用解码
 */
const cancelPendingCover = (): void => {
  if (!pendingCover) return;
  pendingCover.src = "";
  pendingCover = null;
};

/**
 * 预热并解码本地 hero 封面，成功后才允许展示
 * @param url - 本地封面地址
 * @returns 本次解码成功且未被取消时为 true
 */
const warmCover = async (url: string): Promise<boolean> => {
  if (decodedCovers.has(url)) return true;
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  pendingCover = image;
  try {
    await image.decode();
    // 被新一轮加载取消的请求即使解码完成也不能写入缓存
    if (pendingCover !== image) return false;
    pendingCover = null;
    if (decodedCovers.size >= DECODED_COVER_LIMIT) {
      const oldest = decodedCovers.values().next().value;
      if (oldest !== undefined) decodedCovers.delete(oldest);
    }
    decodedCovers.add(url);
    return true;
  } catch {
    if (pendingCover === image) pendingCover = null;
    return false;
  }
};

/** 曲目组装成来源，空则返回 null */
const toSource = (kind: HeroKind, tracks: Track[]): HeroSource | null =>
  tracks.length > 0 ? { kind, featuredIndex: randomIndex(tracks.length), tracks } : null;

/**
 * 首页 hero「每日推荐」
 *
 * 来源：网易云内置每日推荐 / 我喜欢的音乐 / 本地曲库随机
 * 每次进首页随机选一种展示，该来源无内容则顺延下一种。
 * 网易云每日推荐由 data store 按天缓存，失败时静默顺延到下一种来源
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
  /** 网易云内置每日推荐，插件尚未声明 recommend 能力 */
  const canUseDaily = computed(() => dailyProvider.value === "netease");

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
      subtitle: t(`home.hero.${current.kind}.subtitle`, { count: current.tracks.length }),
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
        if (dailyProvider.value === "netease") {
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
    cancelPendingCover();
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
        const cover = resolveTrackCover(built.tracks[built.featuredIndex]);
        // 本地封面在展示前完成解码，失败时仍降级展示不让 loading 卡住
        if (cover && isLocalCover(cover)) {
          await warmCover(cover);
          if (version !== loadVersion) return;
        }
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
