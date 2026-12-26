import type { Track } from "@shared/types/player";
import { resolveTrackCover } from "@shared/utils/track";
import { watch } from "vue";
import { NETEASE_LEVEL } from "@/apis/song/netease";
import { getNextTrackCandidate } from "@/core/player/candidate";
import { resolveTrackSource } from "@/services/audioSource";
import { queue } from "@/stores/queue";
import { useSettingsStore } from "@/stores/settings";
import { useStatusStore } from "@/stores/status";
import { trackIdentity } from "@/utils/track/identity";
import {
  playerPlugin,
  type NativeNextItemOptions,
  type NativeQueueSnapshotItem,
} from "../plugins/player";
import { getPlaybackOccurrenceKey, syncPlaybackOccurrenceQueue } from "./playbackOccurrence";
import { resolveStreamingPlaybackSource } from "./streaming";

/**
 * 原生播放窗口预置
 *
 * 渲染层退到后台会被系统冻结，队列推进、切歌和通知栏按钮随之停摆；
 * 这里把当前播放模式算出的后续若干首一次性交给原生，曲尾由 Media3 自己连播，
 * 渲染层醒来后再按 mediaId 对齐，不重复推进也不漏播
 */

/** 本地文件窗口上限，地址不会过期；覆盖到整轮队列时曲尾后由 Media3 自主循环连播 */
const LOCAL_WINDOW_SIZE = 200;

/** 在线源窗口上限，鉴权地址有时效，深度权衡连播时长与过期风险 */
const REMOTE_WINDOW_SIZE = 4;

/** 原生续窗登记覆盖的队列上限，从头登记才能支撑列表循环的原生绕回 */
const QUEUE_SNAPSHOT_LIMIT = 600;

/** 已预置的窗口曲目标识，顺序与原生队列一致 */
let armedIds: string[] = [];

/** 已预置窗口是否覆盖完整一轮队列 */
let armedLoop = false;

/** 预置批次，异步解析返回时用于丢弃过期结果 */
let armToken = 0;

/** 当前预置窗口里已解析的曲目与歌词归属键，供通知栏预取时间轴 */
let armedLyricItems: ArmedLyricItem[] = [];

/** 等歌词时间轴的订阅方，窗口变化后通知它们重新预取 */
const lyricWindowListeners = new Set<(items: readonly ArmedLyricItem[]) => void>();

/** 预置窗口里的一个曲目：歌词归属键加曲目真值 */
export interface ArmedLyricItem {
  /** 与原生窗口项绑定的歌词归属键 */
  lyricKey: string;
  /** 原生窗口项的播放身份（occurrence mediaId） */
  trackId: string;
  /** 曲目 */
  track: Track;
}

/** 是否已安装队列联动 */
let bound = false;

/** 解析后的可播放地址 */
interface PlayableSource {
  url: string;
  headers?: Record<string, string>;
  /** 在线源地址带时效，需要限制预置深度 */
  remote: boolean;
}

/** 窗口候选：曲目与其在队列里的准确位置 */
interface NextWindowEntry {
  track: Track;
  index: number;
}

/**
 * 挑选原生可读取的封面地址，与通知栏推送保持同一规则
 * @param cover - 渲染层封面地址
 * @returns 原生可直接读取的地址，不可用时为 null
 */
const nativeCoverUrl = (cover: string | undefined): string | null => {
  if (!cover) return null;
  if (cover.startsWith("file:")) return cover;
  if (cover.startsWith("/")) return cover;
  return cover.startsWith("http") ? cover : null;
};

/**
 * 解析曲目的原生可装载地址与鉴权头
 * @param track - 待解析曲目
 * @returns 地址、请求头与是否为在线源，无法解析时为 null
 */
const resolvePlayable = async (track: Track): Promise<PlayableSource | null> => {
  const resolved = await resolveTrackSource(track, { silent: true });
  if (!resolved?.source) return null;
  if (!resolved.source.startsWith("streaming://")) {
    return { url: resolved.source, remote: /^https?:/i.test(resolved.source) };
  }
  const playable = await resolveStreamingPlaybackSource(resolved.source);
  const headers = Object.keys(playable.headers).length > 0 ? playable.headers : undefined;
  return { url: playable.url, headers, remote: true };
};

/**
 * 把曲目转成原生窗口项
 * @param track - 曲目
 * @param source - 已解析的可播放地址
 * @param lyricKey - 歌词归属键
 * @param mediaId - 队列位置的唯一播放身份
 * @param queueIndex - 曲目在队列里的下标
 * @returns 原生窗口项
 */
const toNextItem = (
  track: Track,
  source: PlayableSource,
  lyricKey: string,
  mediaId: string,
  queueIndex: number,
): NativeNextItemOptions => ({
  url: source.url,
  headers: source.headers,
  mediaId,
  title: track.title,
  artist: track.artists.map((artist) => artist.name).join(" / "),
  album: track.album?.name ?? "",
  duration: track.duration ?? 0,
  coverUrl: nativeCoverUrl(resolveTrackCover(track)),
  trackId: track.id,
  source: track.source,
  lyricKey,
  queueIndex,
});

/** 把当前窗口快照通知给歌词时间轴订阅方 */
const notifyLyricWindow = (): void => {
  const snapshot = armedLyricItems.slice();
  for (const listener of lyricWindowListeners) listener(snapshot);
};

/**
 * 读取最近一次预置成功的歌词窗口快照
 * @returns 窗口内曲目、歌词归属键与播放身份的副本
 */
export const getArmedLyricWindow = (): ArmedLyricItem[] => armedLyricItems.slice();

/**
 * 订阅原生预置窗口变化
 * @param listener - 收到窗口内曲目与歌词归属键快照的回调
 * @returns 取消订阅函数
 */
export const subscribeArmedLyricWindow = (
  listener: (items: readonly ArmedLyricItem[]) => void,
): (() => void) => {
  lyricWindowListeners.add(listener);
  return () => {
    lyricWindowListeners.delete(listener);
  };
};

/**
 * 按当前播放模式走出后续曲目序列
 *
 * 复用 core 的候选语义处理跳过关键词、顺序与随机；走出队首说明绕回了一圈，
 * 此时窗口覆盖完整队列，原生可以按整表循环
 * @returns 后续曲目及其队列下标、窗口是否覆盖完整一轮队列
 */
const collectWindow = (): { items: NextWindowEntry[]; loop: boolean } => {
  const status = useStatusStore();
  const settings = useSettingsStore();
  const list = queue.value;
  const context = {
    queue: list,
    fmMode: status.fmMode,
    skipKeywordsSongs: settings.preset.skipKeywordsSongs,
    skipTrackKeywords: settings.preset.skipTrackKeywords,
    shuffleMode: status.shuffleMode,
  };
  const items: NextWindowEntry[] = [];
  const visited = new Set<number>([status.playIndex]);
  let index = status.playIndex;
  let covered = false;
  for (let step = 0; step < LOCAL_WINDOW_SIZE; step += 1) {
    const next = getNextTrackCandidate({ ...context, playIndex: index });
    if (!next) break;
    if (visited.has(next.index)) {
      covered = next.index === status.playIndex;
      break;
    }
    visited.add(next.index);
    items.push({ track: next.track, index: next.index });
    index = next.index;
  }
  const loop = covered && status.repeatMode === "list";
  // 绕回起点时整轮循环已经成立，把当前这首补在窗口末尾，循环才不会跳过它
  if (loop && list[status.playIndex]) {
    items.push({ track: list[status.playIndex], index: status.playIndex });
  }
  return { items, loop };
};

/**
 * 撤掉原生预置的窗口
 */
export const clearNativeNextItem = async (): Promise<void> => {
  armToken += 1;
  armedIds = [];
  armedLoop = false;
  if (armedLyricItems.length > 0) {
    armedLyricItems = [];
    notifyLyricWindow();
  }
  try {
    await playerPlugin.clearNextItem();
  } catch (error) {
    console.warn("[android:player] 撤销原生播放窗口失败", error);
  }
};

/**
 * 按当前播放模式预置后续若干首到原生队列
 *
 * 单曲循环交给播放器自己循环；私人 FM 需要按当前歌曲续取新歌，原生不能替它决定；
 * 队列只剩一项时同样没有可预置的后续曲目
 */
export const armNativeNextItem = async (): Promise<void> => {
  const status = useStatusStore();
  const settings = useSettingsStore();
  // 循环模式始终同步给播放器，单曲循环只有这一侧能表达
  try {
    await playerPlugin.setRepeatMode({ mode: status.repeatMode });
  } catch (error) {
    console.warn("[android:player] 同步循环模式失败", error);
  }
  if (status.fmMode || status.repeatMode === "one" || status.trackLoading) {
    await clearNativeNextItem();
    return;
  }
  if (status.state === "stopped" || status.state === "idle") {
    await clearNativeNextItem();
    return;
  }
  // 登记快照必须始终跟随当前队列刷新：窗口走保留路径时不会重建，
  // 登记过期会让原生续窗解析到已被删除或移动的曲目
  try {
    await playerPlugin.syncNativeQueueSnapshot({
      queue: collectQueueSnapshot(),
      level: NETEASE_LEVEL[settings.player.songLevel],
      songLevel: settings.player.songLevel,
    });
  } catch (error) {
    console.warn("[android:player] 同步续窗登记失败", error);
  }
  const { items, loop } = collectWindow();
  // 队列只剩一首时窗口为空，只要整轮循环成立就仍要让播放器自己循环
  if (items.length === 0 && !loop) {
    await clearNativeNextItem();
    return;
  }
  // 队列结构变化时刷新位置身份；元数据变化不改身份，原生窗口也不需要重建
  syncPlaybackOccurrenceQueue(
    queue.value.map((track) => trackIdentity(track)),
    status.playIndex,
  );
  const itemKeys = items.map((entry) => getPlaybackOccurrenceKey(entry.index));
  if (itemKeys.some((key) => !key)) {
    await clearNativeNextItem();
    return;
  }
  const signature = itemKeys.join("|");
  if (signature === armedIds.join("|") && loop === armedLoop) return;
  // 已预置的窗口还留有后续曲目时不重设原生队列，曲尾频繁重设会打断前台服务
  const upcomingKey = itemKeys[0];
  const tailIndex = upcomingKey ? armedIds.indexOf(upcomingKey) : -1;
  if (loop === armedLoop && tailIndex >= 0 && armedIds.length - tailIndex - 1 >= 1) return;

  const token = ++armToken;
  const window: NativeNextItemOptions[] = [];
  let remoteCount = 0;
  for (let index = 0; index < items.length; index += 1) {
    const { track, index: queueIndex } = items[index];
    const mediaId = itemKeys[index];
    let source: PlayableSource | null = null;
    try {
      source = await resolvePlayable(track);
    } catch (error) {
      console.warn("[android:player] 解析原生下一首失败", error);
    }
    if (token !== armToken) return;
    if (!source) break;
    if (source.remote) {
      // 在线源地址会过期，预置过深会在夜里失效，剩余曲目留给渲染层醒来后重解析
      if (remoteCount >= REMOTE_WINDOW_SIZE) break;
      remoteCount += 1;
    }
    // 静态歌词属于同一首曲，规范曲目身份在多次预置间保持不变，沿用的旧媒体项也仍然对得上
    window.push(toNextItem(track, source, trackIdentity(track), mediaId, queueIndex));
  }
  if (window.length === 0 && !loop) {
    await clearNativeNextItem();
    return;
  }
  // 有曲目解析失败时窗口不完整，整表循环会跳过没预置的曲目，此时退回不循环
  const canLoop = loop && window.length === items.length;
  try {
    const result = await playerPlugin.setNextItems({
      items: window,
      loop: canLoop,
      queue: collectQueueSnapshot(),
      level: NETEASE_LEVEL[settings.player.songLevel],
      songLevel: settings.player.songLevel,
    });
    if (token === armToken) {
      armedIds = window.map((item) => item.mediaId);
      armedLoop = canLoop;
      // 沿用的旧媒体项仍带上一次的归属键，必须用原生返回的实际键与曲目配对
      const armed: ArmedLyricItem[] = [];
      let cursor = 0;
      for (const entry of result?.entries ?? []) {
        while (cursor < window.length && window[cursor].mediaId !== entry.mediaId) cursor += 1;
        if (cursor >= window.length) break;
        const track = items[cursor]?.track;
        if (entry.lyricKey && track) {
          armed.push({ lyricKey: entry.lyricKey, trackId: entry.mediaId, track });
        }
        cursor += 1;
      }
      armedLyricItems = armed;
      notifyLyricWindow();
    }
  } catch (error) {
    if (token !== armToken) return;
    armedIds = [];
    armedLoop = false;
    armedLyricItems = [];
    notifyLyricWindow();
    console.warn("[android:player] 预置原生播放窗口失败", error);
  }
};

/**
 * 收集原生自主续窗的队列登记快照
 *
 * 内置平台与 local 来源进登记，由原生按各平台协议解析或直接装载；
 * 插件音源与流媒体的解析链路只能在渲染层执行，不进登记，保持既有兜底
 * @returns 按队列顺序排列的登记项
 */
const collectQueueSnapshot = (): NativeQueueSnapshotItem[] => {
  const list = queue.value;
  const horizon = Math.min(list.length, QUEUE_SNAPSHOT_LIMIT);
  const entries: NativeQueueSnapshotItem[] = [];
  for (let index = 0; index < horizon; index += 1) {
    const track = list[index];
    if (!track) continue;
    const base = {
      queueIndex: index,
      trackId: track.id,
      title: track.title,
      artist: track.artists.map((artist) => artist.name).join(" / "),
      album: track.album?.name ?? "",
      duration: track.duration ?? 0,
      coverUrl: nativeCoverUrl(resolveTrackCover(track)),
    };
    if (track.source === "local") {
      const localPath = track.cueAudioPath ?? track.path;
      if (!localPath) continue;
      entries.push({ ...base, source: "local", localPath });
      continue;
    }
    if (track.source === "netease") {
      entries.push({ ...base, source: "netease", songId: track.id });
      continue;
    }
    if (track.source === "kugou") {
      entries.push({
        ...base,
        source: "kugou",
        songId: track.id,
        extId: track.extId ?? "",
        albumId: track.album?.id ?? "",
      });
      continue;
    }
    if (track.source === "kuwo") {
      entries.push({ ...base, source: "kuwo", songId: track.id });
      continue;
    }
    if (track.source === "migu") {
      entries.push({
        ...base,
        source: "migu",
        songId: track.id,
        contentId: track.mediaId ?? "",
        extId: track.extId ?? "",
      });
      continue;
    }
    if (track.source === "qqmusic") {
      entries.push({
        ...base,
        source: "qqmusic",
        songId: track.id,
        mediaMid: track.mediaId ?? "",
      });
    }
  }
  return entries;
};

/**
 * 监听队列与播放模式变化，重新预置播放窗口
 */
export const installNativeNextItemWatchers = (): void => {
  if (bound) return;
  bound = true;
  const status = useStatusStore();
  const settings = useSettingsStore();
  watch(
    () =>
      [
        status.playIndex,
        status.repeatMode,
        status.shuffleMode,
        status.fmMode,
        status.state,
        status.trackLoading,
        status.currentTrack?.id,
        queue.value,
        settings.preset.skipKeywordsSongs,
        settings.preset.skipTrackKeywords.join(","),
      ] as const,
    () => {
      void armNativeNextItem();
    },
    { flush: "post" },
  );
};
