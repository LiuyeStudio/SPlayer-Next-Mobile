import type { Component } from "vue";
import type { Platform } from "@shared/types/platform";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideMusic2 from "~icons/lucide/music-2";
import IconLucideAudioLines from "~icons/lucide/audio-lines";
import IconLucideRadio from "~icons/lucide/radio";
import IconLucideSparkles from "~icons/lucide/sparkles";

/** 平台的主题色与识别图标 */
export interface PlatformTheme {
  /** 平台品牌主色 */
  color: string;
  /** 平台识别图标 */
  icon: Component;
}

/** 各在线平台的主题色与识别图标 */
export const PLATFORM_THEME: Record<Platform, PlatformTheme> = {
  netease: { color: "#C20C0C", icon: IconLucideDisc3 },
  qqmusic: { color: "#31C27C", icon: IconLucideMusic2 },
  kugou: { color: "#2A8EF0", icon: IconLucideAudioLines },
  kuwo: { color: "#FF8B00", icon: IconLucideRadio },
  migu: { color: "#E83E8C", icon: IconLucideSparkles },
};
