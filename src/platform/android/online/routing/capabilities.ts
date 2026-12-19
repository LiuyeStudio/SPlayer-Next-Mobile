import type { OnlineFeature } from "@shared/types/online";
import type { Platform } from "@shared/types/platform";

/** 官方接口的登录要求；未列出的功能视为未接入 */
export type OfficialFeatureAccess = "public" | "authenticated";

/** 各平台官方推荐功能支持的业务场景 */
export type OfficialRecommendScene = "home" | "daily" | "personalFm" | "heart" | "listen";

/** 各平台官方账号功能支持的业务范围 */
export type OfficialUserScope = "profile" | "likedSongs" | "favorites";

/** 场景级能力的登录要求；未列出的场景不可调用 */
export const OFFICIAL_RECOMMEND_ACCESS: Readonly<
  Record<Platform, Readonly<Partial<Record<OfficialRecommendScene, OfficialFeatureAccess>>>>
> = {
  netease: {
    home: "public",
    daily: "authenticated",
    personalFm: "authenticated",
    heart: "authenticated",
  },
  qqmusic: {},
  kugou: {
    daily: "authenticated",
    personalFm: "authenticated",
  },
  kuwo: {
    home: "public",
  },
  migu: {
    home: "public",
    daily: "public",
    personalFm: "public",
  },
};

/** 账号级能力的登录要求；未列出的范围不可调用 */
export const OFFICIAL_USER_ACCESS: Readonly<
  Record<Platform, Readonly<Partial<Record<OfficialUserScope, OfficialFeatureAccess>>>>
> = {
  netease: {
    profile: "authenticated",
    likedSongs: "authenticated",
    favorites: "authenticated",
  },
  qqmusic: {},
  kugou: {},
  kuwo: {},
  migu: {},
};

/** 各平台官方适配器真实注册的能力，路由不根据平台名猜测 */
export const OFFICIAL_FEATURE_ACCESS: Readonly<
  Record<Platform, Readonly<Partial<Record<OnlineFeature, OfficialFeatureAccess>>>>
> = {
  netease: {
    search: "public",
    songUrl: "public",
    songDetail: "public",
    lyrics: "public",
    comments: "public",
    cover: "public",
    album: "public",
    artist: "public",
    playlist: "public",
    recommend: "public",
    user: "authenticated",
  },
  qqmusic: {
    search: "public",
    songUrl: "public",
    songDetail: "public",
    lyrics: "public",
    comments: "public",
    cover: "public",
    album: "public",
    artist: "public",
    playlist: "public",
  },
  kugou: {
    search: "public",
    songUrl: "public",
    songDetail: "public",
    lyrics: "public",
    comments: "public",
    cover: "public",
    album: "public",
    artist: "public",
    playlist: "public",
    recommend: "authenticated",
    user: "authenticated",
  },
  kuwo: {
    search: "public",
    songUrl: "public",
    songDetail: "public",
    lyrics: "public",
    comments: "public",
    cover: "public",
    album: "public",
    artist: "public",
    playlist: "public",
    recommend: "public",
  },
  migu: {
    search: "public",
    songUrl: "public",
    songDetail: "public",
    lyrics: "public",
    comments: "public",
    cover: "public",
    album: "public",
    artist: "public",
    playlist: "public",
    recommend: "public",
  },
};
