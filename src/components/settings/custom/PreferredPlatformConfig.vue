<script setup lang="ts">
import { ALL_PLATFORMS, isPlatform, type Platform } from "@shared/types/platform";
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import { getPlatformAccountAdapter } from "@/apis/login/platform";
import {
  getOnlineRoutingPreferences,
  onOnlineRoutingPreferencesChange,
  setOnlineRoutingPreferences,
} from "@/platform/online/preferences";
import { useDataStore } from "@/stores/data";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();
const dataStore = useDataStore();
const preferredPlatform = ref<Platform>(getOnlineRoutingPreferences().preferredPlatform);

/** 当前有持久登录账号的平台 */
const signedInPlatforms = computed(() =>
  ALL_PLATFORMS.filter((platform) => dataStore.getPlatformProfile(platform) !== null),
);

/** 始终提供全部平台，未登录平台追加状态说明 */
const options = computed<SSelectOption[]>(() =>
  ALL_PLATFORMS.map((platform) => {
    const name = t(`settings.platformLogin.platform.${platform}`);
    return {
      value: platform,
      label: signedInPlatforms.value.includes(platform)
        ? name
        : t("settings.platformLogin.preferredPlatform.notLoggedIn", { name }),
    };
  }),
);

/**
 * 持久化并应用所选平台，不要求平台已登录
 * @param value - 选择器提交的平台值
 */
const handleChange = (value: string | number | boolean): void => {
  if (typeof value !== "string" || !isPlatform(value)) return;
  preferredPlatform.value = value;
  setOnlineRoutingPreferences({ preferredPlatform: value });
};

/** 平台账号卡片可能尚未完成刷新，这里主动同步后再展示登录状态 */
onMounted(async () => {
  await Promise.all(
    ALL_PLATFORMS.map(async (platform) => {
      try {
        const profile = await getPlatformAccountAdapter(platform).fetchProfile();
        dataStore.setPlatformProfile(platform, profile);
      } catch (error) {
        console.warn(`[platform] 刷新登录状态失败：${platform}`, error);
      }
    }),
  );
});

const stopPreferences = onOnlineRoutingPreferencesChange((next) => {
  preferredPlatform.value = next.preferredPlatform;
});
onBeforeUnmount(stopPreferences);
</script>

<template>
  <div
    v-bind="$attrs"
    class="flex flex-col gap-3 rounded-xl border border-solid border-outline-variant/15 bg-surface-panel px-4 py-3.5 lt-md:px-3"
  >
    <div class="min-w-0">
      <div class="text-base">{{ t("settings.platformLogin.preferredPlatform.label") }}</div>
      <div class="mt-0.5 text-sm text-on-surface-variant/70 break-words">
        {{ t("settings.platformLogin.preferredPlatform.description") }}
      </div>
    </div>
    <div class="max-w-sm">
      <SSelect
        :model-value="preferredPlatform"
        :options="options"
        @update:model-value="handleChange"
      />
    </div>
  </div>
</template>
