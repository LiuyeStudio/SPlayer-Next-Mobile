import type { Track } from "@shared/types/player";
import { searchSongs } from "@/apis/search";

/** 自动换源时允许的曲目时长误差 */
const MATCH_DURATION_TOLERANCE_MS = 6_000;

/**
 * 归一化用于对比的曲名或歌手文本
 * @param value - 原始文本
 * @returns 保留文字与数字的紧凑小写文本
 */
const normalizeMatchText = (value: string): string =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * 去掉曲名中的括号附注，降低版本后缀对换源匹配的影响
 * @param title - 原始曲名
 * @returns 用于匹配的主标题
 */
const primaryTitle = (title: string): string =>
  normalizeMatchText(title.replace(/[（(【[].*?[)）】\]]/g, ""));

/**
 * 判断候选曲目是否与当前曲目是同一首歌
 * @param source - 当前曲目
 * @param candidate - 网易云搜索候选
 * @returns 曲名、歌手与时长综合匹配时为 true
 */
const isSameSong = (source: Track, candidate: Track): boolean => {
  const sourceTitle = primaryTitle(source.title);
  const candidateTitle = primaryTitle(candidate.title);
  if (!sourceTitle || !candidateTitle) return false;
  if (
    sourceTitle !== candidateTitle &&
    normalizeMatchText(source.title) !== normalizeMatchText(candidate.title)
  ) {
    return false;
  }
  if (source.duration > 0 && candidate.duration > 0) {
    if (Math.abs(source.duration - candidate.duration) > MATCH_DURATION_TOLERANCE_MS) return false;
  }
  const sourceArtists = source.artists
    .map((artist) => normalizeMatchText(artist.name))
    .filter(Boolean);
  const candidateArtists = candidate.artists
    .map((artist) => normalizeMatchText(artist.name))
    .filter(Boolean);
  if (sourceArtists.length > 0) {
    if (candidateArtists.length === 0) return false;
    const artistMatched = sourceArtists.some((name) =>
      candidateArtists.some(
        (other) => other === name || other.includes(name) || name.includes(other),
      ),
    );
    if (!artistMatched) return false;
  }
  return true;
};

/**
 * 在当前平台无法提供歌曲时查找对应的网易云曲目
 * @param track - 当前平台的曲目
 * @returns 时长最接近的匹配曲目，无法可靠匹配时为 null
 */
export const findNeteaseFallbackTrack = async (track: Track): Promise<Track | null> => {
  const artists = track.artists.map((artist) => artist.name).filter(Boolean);
  const keyword = [track.title, ...artists].filter(Boolean).join(" ").trim();
  if (!keyword) return null;
  const result = await searchSongs("netease", keyword, 0, 10);
  const candidates = result.items
    .filter((candidate) => isSameSong(track, candidate))
    .sort((left, right) => {
      const leftDistance =
        track.duration > 0 && left.duration > 0
          ? Math.abs(track.duration - left.duration)
          : Number.MAX_SAFE_INTEGER;
      const rightDistance =
        track.duration > 0 && right.duration > 0
          ? Math.abs(track.duration - right.duration)
          : Number.MAX_SAFE_INTEGER;
      return leftDistance - rightDistance;
    });
  return candidates[0] ?? null;
};
