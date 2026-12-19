import type { SettingCategory } from "@/types/settings-schema";
import CurrentPlatformAccount from "@/components/settings/custom/CurrentPlatformAccount.vue";
import PlatformOrderConfig from "@/components/settings/custom/PlatformOrderConfig.vue";
import { can, platform } from "@/platform/capabilities";
import IconLucideArrowUpDown from "~icons/lucide/arrow-up-down";

/**
 * 平台设置分类
 *
 * 排序与删除只影响搜索页的平台切换条，已下载与收藏数据不受影响
 */
const platformsCategory: SettingCategory = {
  id: "platforms",
  icon: IconLucideArrowUpDown,
  visible: () => can("onlinePlatform") || can("plugins"),
  sections: [
    {
      id: "platformLogin",
      tag: { text: "Beta" },
      // 在线平台账号仅 Android 网易云提供
      visible: () => platform === "android" && can("onlinePlatform"),
      items: [
        {
          key: "currentPlatformAccount",
          type: "custom",
          component: CurrentPlatformAccount,
          fullWidth: true,
          visible: () => platform === "android",
          keywords: [
            "settings.currentPlatformAccount.label",
            "settings.platformLogin.loginWeb",
            "settings.platformLogin.manualCookie",
            "settings.platformLogin.platform.netease",
          ],
        },
      ],
    },
    {
      id: "platforms",
      items: [
        {
          key: "platforms",
          type: "custom",
          component: PlatformOrderConfig,
          fullWidth: true,
          keywords: ["platform", "order", "平台", "排序"],
        },
      ],
    },
  ],
};

export default platformsCategory;
