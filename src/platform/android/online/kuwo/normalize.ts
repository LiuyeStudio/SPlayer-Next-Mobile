/**
 * 把新版网页歌曲字段映射为搜索接口的原始字段，复用现有 Track 格式化逻辑
 */

import type { Track } from "@shared/types/player";
import type { KwPayInfo, KwRawSong } from "@shared/types/platform/kuwo";
import { kwRidOf } from "@shared/utils/platformIds";
import { kwSongToTrack } from "@/utils/format/kuwo";
import { asRecord, pickText } from "./params";

/**
 * 从官方封面地址截出相对路径，供现有格式化器生成 300 尺寸封面
 * @param url - 官方 albumcover 地址
 * @returns 去掉域名与首段尺寸后的相对路径
 */
const coverShortPath = (url: string): string => {
  const marker = "/star/albumcover/";
  const index = url.indexOf(marker);
  if (index < 0) return "";
  const segments = url
    .slice(index + marker.length)
    .split("/")
    .filter(Boolean);
  if (segments.length > 1 && /^\d+$/.test(segments[0])) segments.shift();
  return segments.join("/");
};

/**
 * 将网页歌曲的字段统一为 KwRawSong
 * @param raw - 网页接口返回的歌曲对象
 * @returns 大写字段的原始歌曲对象
 */
export const webSongToRaw = (raw: Record<string, unknown>): KwRawSong => {
  const rid = pickText(raw.rid, raw.RID, kwRidOf(pickText(raw.musicrid, raw.MUSICRID)));
  const coverUrl = pickText(raw.albumpic, raw.pic, raw.pic120);
  const existingPay = asRecord(raw.payInfo);
  return {
    MUSICRID: pickText(raw.MUSICRID, raw.musicrid, rid ? `MUSIC_${rid}` : ""),
    SONGNAME: pickText(raw.SONGNAME, raw.name, raw.songName),
    NAME: pickText(raw.name, raw.NAME, raw.SONGNAME),
    ARTIST: pickText(raw.ARTIST, raw.artist),
    ARTISTID: pickText(raw.ARTISTID, raw.artistid),
    ALBUM: pickText(raw.ALBUM, raw.album),
    ALBUMID: pickText(raw.ALBUMID, raw.albumid),
    AARTIST: pickText(raw.AARTIST, raw.aartist),
    DURATION: pickText(raw.DURATION, raw.duration),
    MINFO: pickText(raw.MINFO),
    N_MINFO: pickText(raw.N_MINFO),
    web_albumpic_short: pickText(raw.web_albumpic_short, coverShortPath(coverUrl)),
    payInfo: Object.keys(existingPay).length ? (existingPay as KwPayInfo) : undefined,
  };
};

/**
 * 将网页歌曲数组转换为 Track 数组
 * @param songs - 网页接口返回的歌曲数组
 * @returns 统一 Track 数组
 */
export const webTracksOf = (songs: unknown): Track[] => {
  if (!Array.isArray(songs)) return [];
  return songs
    .filter((song): song is Record<string, unknown> => !!song && typeof song === "object")
    .map((song) => kwSongToTrack(webSongToRaw(song)));
};
