import { computed, toValue, watch } from "vue";
import type { MaybeRefOrGetter } from "vue";
import type { Track } from "@shared/types/player";
import type { SongDetailResolution } from "@shared/types/songDisplay";
import { fetchAlbum } from "@/apis/album/netease";
import { fetchKugouAlbum } from "@/apis/album/kugou";
import { fetchQQMusicAlbum } from "@/apis/album/qqmusic";
import { fetchKuwoAlbum } from "@/apis/album/kuwo";
import { fetchMiguAlbum } from "@/apis/album/migu";
import { fetchSongDetail } from "@/apis/song/netease";
import { fetchQQMusicSongDetail } from "@/apis/song/qqmusic";
import { fetchKugouSongDetail } from "@/apis/song/kugou";
import { fetchKuwoSongDetail } from "@/apis/song/kuwo";
import { fetchMiguSongDetail } from "@/apis/song/migu";
import {
  createSongDisplayIndex,
  songDisplayKey,
  type SongDisplayDetailFetcher,
  type SongDisplayIndex,
} from "@/services/songDisplayIndex";

/** 按平台官方歌曲详情适配展示补丁 */
const fetchSongDisplay: SongDisplayDetailFetcher = async (request) => {
  if (request.source === "netease") {
    const details = await fetchSongDetail([request.id]);
    return details[request.id] ?? { failed: true };
  }
  if (request.source === "qqmusic") return fetchQQMusicSongDetail(request.id);
  if (request.source === "kugou") return fetchKugouSongDetail(request.id);
  if (request.source === "kuwo") return fetchKuwoSongDetail(request.id);
  if (request.source === "migu") return fetchMiguSongDetail(request.id);
  return { failed: true };
};

/** 专辑详情适配器，仅使用已实现的平台接口补齐封面 */
const fetchAlbumDisplay: SongDisplayDetailFetcher = async (request) => {
  try {
    if (request.source === "netease") {
      const result = await fetchAlbum(request.id);
      return result ? { patch: { album: result.album } } : { failed: true };
    }
    if (request.source === "qqmusic") {
      const result = await fetchQQMusicAlbum(request.id, request.name ?? "");
      return { patch: { album: result.album } };
    }
    if (request.source === "kugou") {
      const result = await fetchKugouAlbum(request.id, request.name ?? "");
      return { patch: { album: result.album } };
    }
    if (request.source === "kuwo") {
      const result = await fetchKuwoAlbum(request.id, request.name ?? "");
      return { patch: { album: result.album } };
    }
    if (request.source === "migu") {
      const result = await fetchMiguAlbum(request.id, request.name ?? "");
      return { patch: { album: result.album } };
    }
    return { failed: true };
  } catch {
    return { failed: true } satisfies SongDetailResolution;
  }
};

let sharedIndex: SongDisplayIndex | undefined;

/**
 * 读取应用级展示元数据索引，首次访问时创建默认适配器
 * @returns 共享的有界展示索引
 */
export const useSongDisplayIndex = (): SongDisplayIndex => {
  if (!sharedIndex) {
    sharedIndex = createSongDisplayIndex({
      loaders: { song: fetchSongDisplay, album: fetchAlbumDisplay },
    });
  }
  return sharedIndex;
};

/** 展示派生选项 */
export interface UseSongDisplayOptions {
  /** 封面尺寸，全屏可传 original */
  variant?: MaybeRefOrGetter<"thumbnail" | "original">;
  /** 是否在挂载及切歌时自动补全，默认开启 */
  autoFetch?: boolean;
}

/**
 * 按当前曲目身份派生展示信息，并在字段不足时触发有界补全
 * @param track - 当前曲目，允许为空或响应式引用
 * @param options - 封面尺寸与自动补全选项
 * @returns 响应式展示模型、加载状态与手动刷新方法
 */
export const useSongDisplay = (
  track: MaybeRefOrGetter<Track | null | undefined>,
  options: UseSongDisplayOptions = {},
) => {
  const index = useSongDisplayIndex();
  const current = computed(() => toValue(track));
  const variant = computed(() => toValue(options.variant) ?? "thumbnail");
  const display = computed(() => index.getDisplay(current.value, variant.value));
  const songLoading = computed(() => index.isLoading(current.value, "song"));
  const albumLoading = computed(() => index.isLoading(current.value, "album"));
  const loading = computed(() => songLoading.value || albumLoading.value);
  const failed = computed(() => index.hasFailure(current.value));

  if (options.autoFetch !== false) {
    watch(
      () => {
        const value = current.value;
        return value ? songDisplayKey(value) : "";
      },
      () => {
        void index.ensure(current.value);
      },
      { immediate: true },
    );
  }

  /** 忽略退避与已有缓存重新拉取当前曲目 */
  const refresh = (): Promise<void> => {
    if (!current.value) return Promise.resolve();
    return index.refresh(current.value);
  };

  return { display, loading, songLoading, albumLoading, failed, refresh };
};
