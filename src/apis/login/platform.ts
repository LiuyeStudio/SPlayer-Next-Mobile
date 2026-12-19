import type { Platform, PlatformProfile } from "@shared/types/platform";
import type { PlatformLoginReason, PlatformLoginStatus } from "@shared/types/platformLogin";
import {
  fetchQQMusicLoginStatus,
  logoutQQMusic,
  qqmusicQrLoginAdapter,
  qqmusicWxQrLoginAdapter,
  setQQMusicCookie,
} from "./qqmusic";
import { fetchKugouLoginStatus, kugouQrLoginAdapter, logoutKugou, setKugouCookie } from "./kugou";
import { androidPlatformAccountAdapters } from "./android";
import { platform as runtimePlatform } from "@/platform/capabilities";

export type QrLoginState = "expired" | "waiting" | "scanned" | "success";

export interface QrLoginAdapter {
  create: () => Promise<{ key: string; content: string }>;
  check: (key: string) => Promise<{
    state: QrLoginState;
    nickname?: string;
    avatarUrl?: string;
  }>;
}

export interface QrLoginOption {
  key: string;
  labelKey: string;
  adapter: QrLoginAdapter;
}

/** 原生或适配器返回的登录反馈，message 为脱敏可展示文案 */
export interface PlatformLoginFeedback {
  ok: boolean;
  error?: string;
  detail?: string;
  status?: PlatformLoginStatus;
  reason?: PlatformLoginReason;
  message?: string;
}

export interface PlatformAccountAdapter {
  /** 平台名称的 i18n 键，由卡片用 t() 解析成当前语言 */
  displayNameKey: string;
  userIdLabel: string;
  fetchProfile: () => Promise<PlatformProfile | null>;
  logout: () => Promise<void>;
  openWebLogin?: () => Promise<boolean>;
  /** 打开网页登录并返回终态、原因码与脱敏文案，缺省时回退 openWebLogin */
  openWebLoginDetailed?: () => Promise<PlatformLoginFeedback>;
  setCookie?: (cookie: string) => Promise<boolean>;
  /** 写入手动 Cookie 并返回终态、原因码与脱敏文案，缺省时回退 setCookie */
  setCookieDetailed?: (cookie: string) => Promise<PlatformLoginFeedback>;
  /** 没有远程资料接口，只以本地持久凭据确认登录资料 */
  localCredentialOnly?: boolean;
  qrLogin?: QrLoginAdapter;
  qrLoginOptions?: QrLoginOption[];
}

const adapters: Partial<Record<Platform, PlatformAccountAdapter>> = {
  qqmusic: {
    displayNameKey: "settings.platformLogin.platform.qqmusic",
    userIdLabel: "UIN",
    fetchProfile: fetchQQMusicLoginStatus,
    logout: logoutQQMusic,
    setCookie: setQQMusicCookie,
    qrLogin: qqmusicQrLoginAdapter,
    qrLoginOptions: [
      {
        key: "qq",
        labelKey: "settings.platformLogin.loginQrQQ",
        adapter: qqmusicQrLoginAdapter,
      },
      {
        key: "wx",
        labelKey: "settings.platformLogin.loginQrWX",
        adapter: qqmusicWxQrLoginAdapter,
      },
    ],
  },
  kugou: {
    displayNameKey: "settings.platformLogin.platform.kugou",
    userIdLabel: "ID",
    fetchProfile: fetchKugouLoginStatus,
    logout: logoutKugou,
    setCookie: setKugouCookie,
    qrLogin: kugouQrLoginAdapter,
  },
};

/**
 * 获取平台账号适配器
 * @param platform - 音乐平台
 * @returns 平台账号适配器
 */
export const getPlatformAccountAdapter = (platform: Platform): PlatformAccountAdapter => {
  const adapter =
    runtimePlatform === "android" ? androidPlatformAccountAdapters[platform] : adapters[platform];
  if (!adapter) throw new Error(`平台暂不支持账号连接: ${platform}`);
  return adapter;
};
