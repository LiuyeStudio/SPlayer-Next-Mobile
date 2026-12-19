import type { SettingCategory } from "@/types/settings-schema";
import PlatformAccount from "@/components/settings/custom/PlatformAccount.vue";
import SkipKeywordsConfig from "@/components/settings/custom/SkipKeywordsConfig.vue";
import UpdateMirrorConfig from "@/components/settings/custom/UpdateMirrorConfig.vue";
import { can, platform } from "@/platform/capabilities";
import IconLucideSettings from "~icons/lucide/settings";

const otherCategory: SettingCategory = {
  id: "other",
  icon: IconLucideSettings,
  sections: [
    {
      id: "platformLogin",
      tag: { text: "Beta" },
      // 在线平台账号由支持该能力的平台提供
      visible: () => can("onlinePlatform"),
      items: [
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
      id: "updateMirror",
      items: [
        {
          key: "updateMirror",
          type: "custom",
          component: UpdateMirrorConfig,
          controlAutoWidth: true,
          descriptionKey: "settings.updateMirror.description",
          keywords: ["settings.updateMirror.label", "settings.updateMirror.hint"],
        },
      ],
    },
    {
      id: "preset",
      items: [
        {
          key: "skipKeywordsSongs",
          type: "custom",
          component: SkipKeywordsConfig,
        },
        {
          key: "hideVipTag",
          type: "switch",
          binding: { store: "settings", path: "preset.hideVipTag" },
          defaultValue: false,
        },
        {
          key: "hideQualityTag",
          type: "switch",
          binding: { store: "settings", path: "preset.hideQualityTag" },
          defaultValue: false,
        },
        {
          key: "hideExplicitTag",
          type: "switch",
          binding: { store: "settings", path: "preset.hideExplicitTag" },
          defaultValue: false,
        },
        {
          key: "showSubtitle",
          type: "switch",
          binding: { store: "settings", path: "preset.showSubtitle" },
          defaultValue: true,
        },
      ],
    },
  ],
};

export default otherCategory;
