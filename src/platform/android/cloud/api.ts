/** Android 云盘上传分组：文件多选、查重编排与原生字节直传的装配层 */

import type {
  CloudUploadApi,
  CloudUploadProgress,
  CloudUploadStage,
} from "@shared/types/cloudUpload";
import { subscribeNativeEvent } from "../native";
import { httpPlugin } from "../plugins/http";
import { storagePlugin } from "../plugins/storage";
import { uploadSongToCloud } from "./upload";

/** 原生进度帧，字节级推送不携带阶段 */
interface NativeProgressFrame {
  uploadId: string;
  loaded: number;
  total: number;
}

/**
 * 从上传错误里提取网易云业务码，与桌面端 ipc 的解析规则一致
 * @param error - 编排层抛出的错误
 * @returns 业务码，非网易云业务错误时为 undefined
 */
const errorCodeOf = (error: unknown): number | undefined => {
  const message = error instanceof Error ? error.message : String(error);
  const matched = message.match(/^netease (\d+)/);
  return matched ? Number(matched[1]) : undefined;
};

/**
 * Android 云盘上传分组
 *
 * 只服务 `window.api.cloud` 的接口形状：云盘列表、删除与纠错走 `window.api.apis`
 * 的 weapi 通道，不经过这里；本分组只承载上传，文件选择与 md5、字节直传
 * 都落在原生插件，渲染层只做编排
 * @returns 云盘上传接口实现
 */
export const createCloudApi = (): CloudUploadApi => {
  const listeners = new Set<(progress: CloudUploadProgress) => void>();

  /** 广播一次阶段进度 */
  const dispatch = (uploadId: string, stage: CloudUploadStage, loaded: number, total: number) => {
    const payload: CloudUploadProgress = { uploadId, stage, loaded, total };
    for (const listener of listeners) listener(payload);
  };

  /** 字节级进度由原生 uploadFile 在 OkHttp 线程直推，统一补充阶段后转发 */
  subscribeNativeEvent<NativeProgressFrame>(
    httpPlugin as unknown as { addListener: never },
    "uploadProgress",
    (frame) => dispatch(frame.uploadId, "uploading", frame.loaded, frame.total),
  );

  return {
    /** 弹出系统文件多选器，返回音频文档的地址/名称/大小 */
    pickSongs: async () => {
      const { canceled, songs } = await storagePlugin.pickAudioSongs();
      if (canceled) return [];
      return songs.map((song) => ({ path: song.uri, name: song.name, size: song.size }));
    },
    /** 上传单首：编排层推送阶段进度，失败时只带网易云业务码 */
    uploadSong: (path, uploadId) =>
      uploadSongToCloud(path, uploadId, (progress) =>
        dispatch(uploadId, progress.stage, progress.loaded, progress.total),
      ).catch((error: unknown) => ({
        success: false,
        instant: false,
        errorCode: errorCodeOf(error),
      })),
    /** 订阅上传进度，返回取消订阅函数 */
    onUploadProgress: (callback) => {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
  };
};
