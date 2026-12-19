import type { SettingCategory } from "@/types/settings-schema";
import SkipKeywordsConfig from "@/components/settings/custom/SkipKeywordsConfig.vue";
import UpdateMirrorConfig from "@/components/settings/custom/UpdateMirrorConfig.vue";
import IconLucideSettings from "~icons/lucide/settings";

const otherCategory: SettingCategory = {
  id: "other",
  icon: IconLucideSettings,
  sections: [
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
