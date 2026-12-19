import type { SettingCategory } from "@/types/settings-schema";
import PlatformAccount from "@/components/settings/custom/PlatformAccount.vue";
import PreferredPlatformConfig from "@/components/settings/custom/PreferredPlatformConfig.vue";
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
      // 在线平台账号由支持该能力的平台提供
      visible: () => can("onlinePlatform"),
      items: [
        {
          key: "preferredPlatform",
          type: "custom",
          component: PreferredPlatformConfig,
          fullWidth: true,
          visible: () => platform === "android",
          keywords: [
            "settings.platformLogin.preferredPlatform.label",
            "settings.platformLogin.preferredPlatform.description",
          ],
        },
        {
          key: "qmAccount",
          type: "custom",
          component: PlatformAccount,
          componentProps: { platform: "qqmusic" },
          fullWidth: true,
          descriptionKey: "settings.platformLogin.desc",
          keywords: [
            "settings.platformLogin.title",
            "settings.platformLogin.desc",
            "settings.platformLogin.loginWeb",
            "settings.platformLogin.manualCookie",
          ],
        },
        {
          key: "kgAccount",
          type: "custom",
          component: PlatformAccount,
          componentProps: { platform: "kugou" },
          fullWidth: true,
          descriptionKey: "settings.platformLogin.desc",
          keywords: [
            "settings.platformLogin.title",
            "settings.platformLogin.desc",
            "settings.platformLogin.loginQr",
            "settings.platformLogin.manualCookie",
          ],
        },
        {
          key: "neAccount",
          type: "custom",
          component: PlatformAccount,
          componentProps: { platform: "netease" },
          fullWidth: true,
          visible: () => platform === "android",
          descriptionKey: "settings.platformLogin.desc",
          keywords: [
            "settings.platformLogin.title",
            "settings.platformLogin.desc",
            "settings.platformLogin.loginWeb",
            "settings.platformLogin.manualCookie",
          ],
        },
        {
          key: "mgAccount",
          type: "custom",
          component: PlatformAccount,
          componentProps: { platform: "migu" },
          fullWidth: true,
          visible: () => platform === "android",
          descriptionKey: "settings.platformLogin.desc",
          keywords: [
            "settings.platformLogin.title",
            "settings.platformLogin.desc",
            "settings.platformLogin.loginWeb",
            "settings.platformLogin.manualCookie",
          ],
        },
      ],
    },
    {
      id: "platformConfig",
      tag: { text: "Beta" },
      // 酷狗登录版本参数由桌面登录实现消费，Android 无对应入口
      visible: () => platform !== "android" && can("onlinePlatform"),
      items: [
        {
          key: "kugouLoginVersion",
          type: "select",
          binding: { store: "settings", path: "system.system.kugouLoginVersion" },
          options: [
            { value: "standard", labelKey: "settings.kugouLoginVersion.standard" },
            { value: "concept", labelKey: "settings.kugouLoginVersion.concept" },
          ],
          defaultValue: "standard",
          confirm: {
            titleKey: "settings.confirm.kugouLoginVersionTitle",
            contentKey: "settings.confirm.kugouLoginVersionContent",
            type: "warning",
          },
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
