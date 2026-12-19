import {
  buildQuery,
  fetchJson,
  PlatformRequestError,
  type PlatformModule,
  type PlatformResponse,
} from "../../http";
import { fetchMgSong, mgText } from "./song";

/** 咪咕媒体资源接口的公共主机 */
const RESOURCE_HOST = "https://app.c.nf.migu.cn";

/** 咪咕 PC 页面接口的公共主机 */
const WEB_HOST = "https://app.u.nf.migu.cn";

/** 咪咕图片资源的默认前缀 */
const ASSET_PREFIX = "https://d.musicapp.migu.cn";

/** JSON 对象 */
type JsonRecord = Record<string, unknown>;

/**
 * 仅接受 JSON 对象，其余值转为空对象
 * @param value - 待检查的值
 * @returns JSON 对象
 */
const asRecord = (value: unknown): JsonRecord =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};

/**
 * 仅保留数组中的 JSON 对象
 * @param value - 待检查的值
 * @returns JSON 对象数组
 */
const asRecords = (value: unknown): JsonRecord[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item),
      )
    : [];

/**
 * 过滤空地址
 * @param values - 候选地址
 * @returns 非空地址列表
 */
const compactUrls = (values: string[]): string[] => values.filter(Boolean);

/**
 * 补全咪咕相对资源地址
 * @param value - 接口返回的地址
 * @returns 可访问的绝对地址
 */
const assetUrl = (value: unknown): string => {
  const url = mgText(value);
  if (!url) return "";
  return /^https?:\/\//i.test(url) ? url : `${ASSET_PREFIX}${url.startsWith("/") ? "" : "/"}${url}`;
};

/**
 * 解析正整数分页参数
 * @param value - 调用方分页值
 * @param fallback - 缺省值
 * @returns 合法页码
 */
const pageNumber = (value: unknown, fallback: number): number => {
  const number = Number(mgText(value));
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
};

/**
 * 解析非负数量
 * @param value - 接口数值或带单位的文本
 * @returns 数量，无法解析时为零
 */
const countNumber = (value: unknown): number => {
  const text = mgText(value).replace(/[^\d]/g, "");
  const number = Number(text);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
};

/**
 * 构造明确的参数拒绝响应
 * @param message - 拒绝原因
 * @returns 业务拒绝响应
 */
export const mgReject = (message: string): PlatformResponse => ({
  status: 400,
  body: { code: 400, message },
});

/**
 * 调用需校验业务码的咪咕公开资源接口
 * @param host - 接口主机
 * @param path - 接口路径与查询串
 * @param label - 失败时的资源名称
 * @returns 官方原始响应
 */
const mgPublicGet = async (host: string, path: string, label: string): Promise<JsonRecord> => {
  const response = await fetchJson(`${host}${path}`);
  const code = mgText(response.body.code);
  if (code !== "000000") {
    const info = mgText(response.body.info) || mgText(response.body.message) || code;
    throw new PlatformRequestError(`咪咕${label}失败：${info}`, response.status, response.body);
  }
  return response.body;
};

/**
 * 取得专辑元数据
 * @param albumId - 专辑 id
 * @returns 官方 data 字段
 */
const fetchAlbumInfo = async (albumId: string): Promise<JsonRecord> => {
  const body = await mgPublicGet(
    RESOURCE_HOST,
    `/resource/album/v2.0?${buildQuery({ albumId })}`,
    "专辑详情",
  );
  return asRecord(body.data);
};

/**
 * 将专辑元数据归一化
 * @param albumId - 请求的专辑 id
 * @param info - 官方专辑元数据
 * @returns 统一专辑字段
 */
const normalizeAlbum = (albumId: string, info: JsonRecord): JsonRecord => {
  const images = compactUrls(asRecords(info.imgItems).map((item) => assetUrl(item.img)));
  return {
    id: mgText(info.albumId) || albumId,
    name: mgText(info.title),
    cover: images[0] ?? "",
    coverOriginal: images.at(-1) ?? "",
    images,
    artist: mgText(info.singer),
    artistId: mgText(info.singerId),
    publishTime: mgText(info.publishTime),
    description: mgText(info.summary),
    raw: info,
  };
};

/**
 * 读取专辑歌曲页
 * @param albumId - 专辑 id
 * @param pageNo - 页码
 * @returns 官方歌曲页 data
 */
const fetchAlbumSongs = async (albumId: string, pageNo: number): Promise<JsonRecord> => {
  const body = await mgPublicGet(
    RESOURCE_HOST,
    `/MIGUM3.0/resource/album/song/v2.0?${buildQuery({ albumId, pageNo })}`,
    "专辑歌曲",
  );
  return asRecord(body.data);
};

/**
 * 获取专辑元数据与首屏歌曲
 * @param params - `{ albumId, pageNo? }`
 * @returns 专辑、歌曲列表与原始元数据
 */
export const mgAlbum: PlatformModule = async (params) => {
  const albumId = mgText(params.albumId ?? params.id);
  if (!albumId) return mgReject("专辑详情缺少 albumId");
  const [info, page] = await Promise.all([
    fetchAlbumInfo(albumId),
    fetchAlbumSongs(albumId, pageNumber(params.pageNo ?? params.page, 1)),
  ]);
  const songs = asRecords(page.songList);
  const total = countNumber(info.totalCount) || countNumber(page.totalCount) || songs.length;
  return {
    status: 200,
    body: {
      code: 200,
      ...normalizeAlbum(albumId, info),
      total,
      songs,
      hasMore: Boolean(page.hasNext),
    },
  };
};

/**
 * 获取专辑歌曲
 * @param params - `{ albumId, pageNo? }`
 * @returns 专辑 id、歌曲列表与总数
 */
export const mgAlbumSongs: PlatformModule = async (params) => {
  const albumId = mgText(params.albumId ?? params.id);
  if (!albumId) return mgReject("专辑歌曲缺少 albumId");
  const page = await fetchAlbumSongs(albumId, pageNumber(params.pageNo ?? params.page, 1));
  const songs = asRecords(page.songList);
  return {
    status: 200,
    body: {
      code: 200,
      id: albumId,
      total: countNumber(page.totalCount) || songs.length,
      songs,
      hasMore: Boolean(page.hasNext),
    },
  };
};

/**
 * 递归收集指定 view 的页面区块
 * @param value - 待遍历节点
 * @param target - 目标 view 名称
 * @param result - 收集结果
 * @returns 无返回值
 */
const collectViews = (value: unknown, target: string, result: JsonRecord[]): void => {
  if (Array.isArray(value)) {
    for (const child of value) collectViews(child, target, result);
    return;
  }
  const record = asRecord(value);
  if (!Object.keys(record).length) return;
  if (mgText(record.view) === target) result.push(record);
  for (const child of Object.values(record)) collectViews(child, target, result);
};

/**
 * 递归收集页面内的歌曲节点
 * @param value - 待遍历节点
 * @param result - 原始歌曲列表
 * @returns 无返回值
 */
const collectSongs = (value: unknown, result: JsonRecord[]): void => {
  if (Array.isArray(value)) {
    for (const child of value) collectSongs(child, result);
    return;
  }
  const record = asRecord(value);
  if (!Object.keys(record).length) return;
  const song = asRecord(record.songItem);
  if (Object.keys(song).length) {
    result.push(song);
    return;
  }
  for (const child of Object.values(record)) collectSongs(child, result);
};

/**
 * 取得歌手页面元数据
 * @param artistId - 歌手 id
 * @returns 官方 data 字段
 */
const fetchArtistInfo = async (artistId: string): Promise<JsonRecord> => {
  const body = await mgPublicGet(
    WEB_HOST,
    `/pc/bmw/singer/info/v1.1?${buildQuery({ singerId: artistId })}`,
    "歌手详情",
  );
  return asRecord(body.data);
};

/**
 * 将歌手页面区块归一化
 * @param artistId - 请求的歌手 id
 * @param data - 官方歌手页面数据
 * @returns 统一歌手字段
 */
const normalizeArtist = (artistId: string, data: JsonRecord): JsonRecord => {
  const items: JsonRecord[] = [];
  const tabs: JsonRecord[] = [];
  collectViews(data, "ZJ-SingerDetail-Item", items);
  collectViews(data, "ZJ-Tab-Item", tabs);
  const info = items[0] ?? {};
  const counts = new Map(tabs.map((tab) => [mgText(tab.action), countNumber(tab.txt2)]));
  const images = compactUrls([assetUrl(info.img), assetUrl(info.img2), assetUrl(info.img3)]);
  const avatar = assetUrl(info.img2) || assetUrl(info.img);
  return {
    id: artistId,
    name: mgText(info.txt) || artistId,
    cover: avatar,
    avatar,
    coverOriginal: assetUrl(info.img3) || avatar,
    images,
    songCount: counts.get("song") ?? 0,
    videoCount: counts.get("mv") ?? 0,
    albumCount: counts.get("album") ?? 0,
    raw: info,
  };
};

/**
 * 读取歌手歌曲页
 * @param artistId - 歌手 id
 * @param pageNo - 页码
 * @returns 原始歌曲列表
 */
const fetchArtistSongs = async (artistId: string, pageNo: number): Promise<JsonRecord[]> => {
  const body = await mgPublicGet(
    WEB_HOST,
    `/pc/bmw/singer/song/v1.0?${buildQuery({ pageNo, singerId: artistId, type: 1 })}`,
    "歌手歌曲",
  );
  const songs: JsonRecord[] = [];
  collectSongs(asRecord(body.data).contents, songs);
  return songs;
};

/**
 * 读取歌手专辑页
 * @param artistId - 歌手 id
 * @param pageNo - 页码
 * @returns 归一化专辑摘要
 */
const fetchArtistAlbums = async (artistId: string, pageNo: number): Promise<JsonRecord[]> => {
  const body = await mgPublicGet(
    WEB_HOST,
    `/pc/bmw/singer/album/v1.0?${buildQuery({ pageNo, singerId: artistId })}`,
    "歌手专辑",
  );
  const items: JsonRecord[] = [];
  collectViews(asRecord(body.data).contents, "ZJ-Album-Item", items);
  return items.map((item) => ({
    id: mgText(item.resId),
    type: mgText(item.resType) === "1" ? "digital" : "normal",
    name: mgText(item.txt),
    cover: assetUrl(item.img),
    artist: mgText(item.txt2),
    publishTime: mgText(item.txt3),
    raw: item,
  }));
};

/**
 * 获取歌手资料、首批歌曲与专辑
 * @param params - `{ artistId | singerId }`
 * @returns 歌手、歌曲、专辑与页面元数据
 */
export const mgArtist: PlatformModule = async (params) => {
  const artistId = mgText(params.artistId ?? params.singerId ?? params.id);
  if (!artistId) return mgReject("歌手详情缺少 artistId");
  const pageNo = pageNumber(params.pageNo ?? params.page, 1);
  const [info, songs, albums] = await Promise.all([
    fetchArtistInfo(artistId),
    fetchArtistSongs(artistId, pageNo),
    fetchArtistAlbums(artistId, pageNo),
  ]);
  const artist = normalizeArtist(artistId, info);
  return {
    status: 200,
    body: { code: 200, artist, songs, albums, raw: info },
  };
};

/**
 * 获取歌手歌曲
 * @param params - `{ artistId | singerId, pageNo? }`
 * @returns 歌手 id、歌曲与总数
 */
export const mgArtistSongs: PlatformModule = async (params) => {
  const artistId = mgText(params.artistId ?? params.singerId ?? params.id);
  if (!artistId) return mgReject("歌手歌曲缺少 artistId");
  const pageNo = pageNumber(params.pageNo ?? params.page, 1);
  const [info, songs] = await Promise.all([
    fetchArtistInfo(artistId),
    fetchArtistSongs(artistId, pageNo),
  ]);
  const total = Number(normalizeArtist(artistId, info).songCount) || songs.length;
  return {
    status: 200,
    body: {
      code: 200,
      id: artistId,
      total,
      songs,
      hasMore: (pageNo - 1) * 50 + songs.length < total,
    },
  };
};

/**
 * 获取歌手专辑
 * @param params - `{ artistId | singerId, pageNo? }`
 * @returns 歌手 id、专辑与总数
 */
export const mgArtistAlbums: PlatformModule = async (params) => {
  const artistId = mgText(params.artistId ?? params.singerId ?? params.id);
  if (!artistId) return mgReject("歌手专辑缺少 artistId");
  const pageNo = pageNumber(params.pageNo ?? params.page, 1);
  const [info, albums] = await Promise.all([
    fetchArtistInfo(artistId),
    fetchArtistAlbums(artistId, pageNo),
  ]);
  const total = Number(normalizeArtist(artistId, info).albumCount) || albums.length;
  return {
    status: 200,
    body: {
      code: 200,
      id: artistId,
      total,
      albums,
      hasMore: (pageNo - 1) * 10 + albums.length < total,
    },
  };
};

/**
 * 取得歌单元数据
 * @param playlistId - 歌单 id
 * @returns 官方 data 字段
 */
const fetchPlaylistInfo = async (playlistId: string): Promise<JsonRecord> => {
  const body = await mgPublicGet(
    RESOURCE_HOST,
    `/resource/playlist/v2.0?${buildQuery({ playlistId })}`,
    "歌单详情",
  );
  return asRecord(body.data);
};

/**
 * 将歌单元数据归一化
 * @param playlistId - 请求的歌单 id
 * @param info - 官方歌单元数据
 * @param recReason - 推荐理由
 * @returns 统一歌单字段
 */
export const normalizeMiguPlaylist = (
  playlistId: string,
  info: JsonRecord,
  recReason?: unknown,
): JsonRecord => {
  const image = asRecord(info.imgItem);
  const operations = asRecord(info.opNumItem);
  const cover = assetUrl(image.img) || assetUrl(info.originalImgUrl);
  const ownerName = mgText(info.ownerName);
  const tags = asRecords(info.tags).map((tag) => ({
    id: mgText(tag.tagId),
    name: mgText(tag.tagName),
    raw: tag,
  }));
  return {
    id: mgText(info.musicListId) || playlistId,
    name: mgText(info.title),
    description: mgText(info.summary),
    creator: ownerName,
    creatorName: ownerName,
    creatorId: mgText(info.ownerId),
    creatorCover: assetUrl(info.ownerPic),
    cover,
    coverOriginal: assetUrl(info.originalImgUrl) || cover,
    total: countNumber(info.musicNum),
    playCount: countNumber(operations.playNum),
    commentCount: countNumber(operations.commentNum),
    shareCount: countNumber(operations.shareNum),
    publishTime: mgText(info.publishTime),
    tags,
    recReason: mgText(recReason),
    raw: info,
  };
};

/**
 * 读取歌单歌曲页
 * @param playlistId - 歌单 id
 * @param pageNo - 页码
 * @param pageSize - 每页数量
 * @returns 官方歌曲页 data
 */
const fetchPlaylistSongs = async (
  playlistId: string,
  pageNo: number,
  pageSize: number,
): Promise<JsonRecord> => {
  const body = await mgPublicGet(
    RESOURCE_HOST,
    `/MIGUM3.0/resource/playlist/song/v2.0?${buildQuery({ playlistId, pageNo, pageSize })}`,
    "歌单歌曲",
  );
  return asRecord(body.data);
};

/**
 * 获取歌单元数据与首屏歌曲
 * @param params - `{ playlistId | id, pageNo?, pageSize? }`
 * @returns 歌单、歌曲列表与原始元数据
 */
export const mgPlaylist: PlatformModule = async (params) => {
  const playlistId = mgText(params.playlistId ?? params.id);
  if (!playlistId) return mgReject("歌单详情缺少 playlistId");
  const pageNo = pageNumber(params.pageNo ?? params.page, 1);
  const pageSize = pageNumber(params.pageSize ?? params.limit, 50);
  const [info, page] = await Promise.all([
    fetchPlaylistInfo(playlistId),
    fetchPlaylistSongs(playlistId, pageNo, pageSize),
  ]);
  const songs = asRecords(page.songList);
  const playlist = normalizeMiguPlaylist(playlistId, info);
  const total = Number(playlist.total) || countNumber(page.totalCount) || songs.length;
  return {
    status: 200,
    body: {
      code: 200,
      ...playlist,
      total,
      songs,
      hasMore: (pageNo - 1) * pageSize + songs.length < total,
      raw: { metadata: info, songsPage: page },
    },
  };
};

/**
 * 获取歌单歌曲
 * @param params - `{ playlistId | id, pageNo?, pageSize? }`
 * @returns 歌单 id、歌曲与总数
 */
export const mgPlaylistSongs: PlatformModule = async (params) => {
  const playlistId = mgText(params.playlistId ?? params.id);
  if (!playlistId) return mgReject("歌单歌曲缺少 playlistId");
  const pageNo = pageNumber(params.pageNo ?? params.page, 1);
  const pageSize = pageNumber(params.pageSize ?? params.limit, 50);
  const page = await fetchPlaylistSongs(playlistId, pageNo, pageSize);
  const songs = asRecords(page.songList);
  const total = countNumber(page.totalCount) || songs.length;
  return {
    status: 200,
    body: {
      code: 200,
      id: playlistId,
      total,
      songs,
      hasMore: (pageNo - 1) * pageSize + songs.length < total,
    },
  };
};

/**
 * 从专辑、歌手或歌曲的官方元数据提取封面
 * @param type - 封面资源类型
 * @param id - 资源 id
 * @returns 封面资源或未找到拒绝
 */
export const mgCover: PlatformModule = async (params) => {
  const requestedType = mgText(params.type ?? params.kind).toLowerCase();
  const id = mgText(
    params.albumId ??
      params.artistId ??
      params.singerId ??
      params.songId ??
      params.contentId ??
      params.id,
  );
  let type =
    requestedType === "singer" || requestedType === "artist_detail"
      ? "artist"
      : requestedType === "album_detail"
        ? "album"
        : requestedType === "song_detail"
          ? "song"
          : requestedType;
  if (!type) {
    if (params.albumId) type = "album";
    else if (params.artistId || params.singerId) type = "artist";
    else if (params.songId || params.contentId) type = "song";
  }
  if (!id) return mgReject("封面查询缺少资源 id");
  if (type === "album") {
    const info = await fetchAlbumInfo(id);
    const album = normalizeAlbum(id, info);
    return {
      status: 200,
      body: {
        code: 200,
        type: "album",
        id,
        cover: album.cover,
        coverOriginal: album.coverOriginal,
        images: album.images,
        raw: info,
      },
    };
  }
  if (type === "artist") {
    const info = await fetchArtistInfo(id);
    const artist = normalizeArtist(id, info);
    return {
      status: 200,
      body: {
        code: 200,
        type: "artist",
        id,
        cover: artist.cover,
        coverOriginal: artist.coverOriginal,
        images: artist.images,
        raw: info,
      },
    };
  }
  if (type === "song") {
    const song = (await fetchMgSong(id)).songs[0] ?? {};
    const images = compactUrls([assetUrl(song.img1), assetUrl(song.img2), assetUrl(song.img3)]);
    return {
      status: 200,
      body: {
        code: 200,
        type: "song",
        id,
        cover: images[0] ?? "",
        coverOriginal: images.at(-1) ?? "",
        images,
        raw: song,
      },
    };
  }
  return mgReject("封面查询缺少 type，支持 album、artist、song");
};
