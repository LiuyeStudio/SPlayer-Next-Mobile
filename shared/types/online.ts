import type { Platform } from "./platform";

/** 与具体平台无关的在线功能标识，路由、入口显隐与插件声明共用 */
export type OnlineFeature =
  | "search"
  | "songUrl"
  | "songDetail"
  | "lyrics"
  | "comments"
  | "cover"
  | "album"
  | "artist"
  | "playlist"
  | "recommend"
  | "user";

/** 在线提供方的来源；网易云兜底也是一条普通的官方提供方路径 */
export type OnlineProviderKind = "official" | "plugin" | "fallback";

/** 一个提供方实际声明的能力，平台是数据而不是调用方猜测 */
export interface OnlineProviderDescriptor {
  /** 注册表内唯一标识，例如 official:qqmusic 或 plugin:example:qqmusic */
  id: string;
  kind: OnlineProviderKind;
  platform: Platform;
  features: readonly OnlineFeature[];
}

/** 插件在清单或运行时注册时声明的平台能力 */
export interface PluginOnlineCapability {
  platform: Platform;
  features: OnlineFeature[];
}

/** 功能解析后的鉴权结论，hidden 表示入口不应出现 */
export type OnlineAccess = "available" | "loginRequired" | "hidden";

/** 交给界面消费的功能解析结果 */
export interface OnlineFeatureResolution {
  feature: OnlineFeature;
  access: OnlineAccess;
  /** 真正承接请求的平台与提供方，hidden 时为空 */
  platform?: Platform;
  providerId?: string;
  /** 是否走了跨平台网易云兜底 */
  fallback: boolean;
}
