/** Android 云盘上传编排：查重、秒传导入与 NOS 直传 */

import type { CloudUploadResult, CloudUploadStage } from "@shared/types/cloudUpload";
import { httpPlugin } from "../plugins/http";
import { storagePlugin } from "../plugins/storage";
import { NeteaseRequestError, request } from "../online/netease/transport";

/** 私有云盘音频 bucket */
const BUCKET = "jd-musicrep-privatecloud-audio-public";

/** 上传服务器地址探测接口 */
const UPLOAD_LBS_URL = "https://wanproxy.127.net/lbs?version=1.0&bucketname=";

/** NOS 上传整体超时毫秒，弱网上传大文件需要放宽 */
const NOS_UPLOAD_TIMEOUT_MS = 30 * 60 * 1000;

/** 扩展名 → Content-Type，与桌面端 electron/main/services/cloudUpload.ts 保持一致 */
const MIME_BY_EXT: Record<string, string> = {
  mp3: "audio/mpeg",
  flac: "audio/flac",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  wma: "audio/x-ms-wma",
  ape: "audio/x-ape",
  aiff: "audio/aiff",
};

/** 进度回调形态，与桌面端 uploadCloudSong 保持一致 */
type ProgressFn = (progress: { stage: CloudUploadStage; loaded: number; total: number }) => void;

/**
 * 上传编排必须检查业务码，避免包装为 HTTP 200 的错误继续执行
 * @param response - 网易云响应
 */
const ensureSuccess = (response: { status: number; body: Record<string, unknown> }): void => {
  if (response.status !== 200 || Number(response.body.code) !== 200) {
    throw new NeteaseRequestError(
      `netease ${response.status}: ${String(response.body.msg ?? "")}`,
      response.status,
      response.body,
    );
  }
};

/**
 * 取 NOS 上传服务器地址
 * @returns 上传主机名
 */
const fetchUploadHost = async (): Promise<string> => {
  const response = await httpPlugin.request({
    url: `${UPLOAD_LBS_URL}${BUCKET}`,
    method: "GET",
    timeoutMs: 10000,
  });
  if (response.status >= 400) throw new Error(`获取上传服务器地址失败: HTTP ${response.status}`);
  const data = JSON.parse(response.body) as { upload?: string[] };
  const host = data.upload?.[0];
  if (!host) throw new Error("获取上传服务器地址失败");
  return host;
};

/**
 * 把字节流直传到 NOS，字节级进度由原生 uploadProgress 事件推送
 * @param uploadUrl - 完整上传地址
 * @param uri - 本地文档地址
 * @param token - x-nos-token
 * @param md5 - 十六进制 md5(Content-MD5)
 * @param mime - Content-Type
 * @param uploadId - 上传项标识，进度事件据此回传
 */
const uploadToNos = async (
  uploadUrl: string,
  uri: string,
  token: string,
  md5: string,
  mime: string,
  uploadId: string,
): Promise<void> => {
  const response = await httpPlugin.uploadFile({
    url: uploadUrl,
    headers: { "x-nos-token": token, "Content-MD5": md5, "Content-Type": mime },
    uri,
    uploadId,
    timeoutMs: NOS_UPLOAD_TIMEOUT_MS,
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`NOS ${response.status}: ${response.body}`);
  }
};

/**
 * 上传单首歌曲到网易云云盘
 * @param uri - 本地音频文档地址（content:// 或 file://）
 * @param uploadId - 上传项标识，进度事件据此绑定队列
 * @param onProgress - 阶段/字节进度回调，字节进度另由原生事件直推
 * @returns 上传结果(含是否秒传、songId)
 */
export const uploadSongToCloud = async (
  uri: string,
  uploadId: string,
  onProgress: ProgressFn,
): Promise<CloudUploadResult> => {
  const probe = await storagePlugin.probeAudio({ uri });
  const fullName = probe.displayName || probe.title || "audio";
  const ext = fullName.match(/\.([^.]+)$/)?.[1]?.toLowerCase() || "mp3";
  const baseName = fullName.replace(/\.[^.]+$/, "");
  const mime = MIME_BY_EXT[ext] ?? "audio/mpeg";
  const title = probe.title || baseName;
  const artist = probe.artist || "未知艺术家";
  const album = probe.album || "未知专辑";
  const fileSize = probe.size;
  if (fileSize <= 0) throw new Error("无法读取文件大小");

  onProgress({ stage: "checking", loaded: 0, total: fileSize });
  const { md5 } = await storagePlugin.computeAudioMd5({ uri });

  const checkRes = await request("/api/cloud/upload/check", {
    bitrate: "999000",
    ext: "",
    length: fileSize,
    md5,
    songId: "0",
    version: 1,
  });
  ensureSuccess(checkRes);
  if (typeof checkRes.body.needUpload !== "boolean") throw new Error("云盘查重结果缺少上传标识");
  const needUpload = Boolean(checkRes.body?.needUpload);
  const checkSongId = checkRes.body?.songId;

  /** 已有曲库文件通过导入建立关联，避免重复申请上传凭据或传输字节 */
  if (!needUpload) {
    onProgress({ stage: "finishing", loaded: fileSize, total: fileSize });
    const checkV2 = await request("/api/cloud/upload/check/v2", {
      uploadType: 0,
      songs: JSON.stringify([{ md5, songId: -2, bitrate: 999000, fileSize }]),
    });
    ensureSuccess(checkV2);
    const data = checkV2.body?.data as { upload?: unknown; songId?: unknown }[] | undefined;
    const matched = data?.[0];
    if (!matched?.songId) throw new Error("秒传查重失败");
    if (Number(matched.upload) === 2) throw new Error("该歌曲无法导入云盘");
    const importRes = await request("/api/cloud/user/song/import", {
      uploadType: 0,
      songs: JSON.stringify([
        {
          songId: matched.songId,
          bitrate: 999000,
          song: title,
          artist,
          album,
          fileName: `${title}.${ext}`,
        },
      ]),
    });
    ensureSuccess(importRes);
    return { success: true, instant: true, songId: String(matched.songId) };
  }

  const tokenRes = await request(
    "/api/nos/token/alloc",
    {
      bucket: BUCKET,
      ext,
      filename: baseName.replace(/\s/g, "").replace(/\./g, "_"),
      local: false,
      nos_product: 3,
      type: "audio",
      md5,
    },
    { crypto: "weapi" },
  );
  ensureSuccess(tokenRes);
  const result = tokenRes.body?.result as
    { objectKey?: unknown; token?: unknown; resourceId?: unknown } | undefined;
  if (!result?.objectKey || !result?.token || result.resourceId == null) {
    throw new Error("获取上传 token 失败");
  }
  const { token, objectKey, resourceId } = result;

  onProgress({ stage: "uploading", loaded: 0, total: fileSize });
  const uploadHost = await fetchUploadHost();
  const objectPath = String(objectKey).replace(/\//g, "%2F");
  const uploadUrl = `${uploadHost}/${BUCKET}/${objectPath}?offset=0&complete=true&version=1.0`;
  await uploadToNos(uploadUrl, uri, String(token), md5, mime, uploadId);

  onProgress({ stage: "finishing", loaded: fileSize, total: fileSize });
  const infoRes = await request("/api/upload/cloud/info/v2", {
    md5,
    songid: checkSongId,
    filename: fullName,
    song: title,
    album,
    artist,
    bitrate: "999000",
    resourceId,
  });
  ensureSuccess(infoRes);
  const songId = infoRes.body?.songId;
  if (songId == null) throw new Error("提交云盘信息失败");
  const publishRes = await request("/api/cloud/pub/v2", { songid: songId });
  ensureSuccess(publishRes);

  return {
    success: true,
    instant: false,
    songId: String(songId),
  };
};
