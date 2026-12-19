<script setup lang="ts">
import { ALL_PLATFORMS, type Platform } from "@shared/types/platform";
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
const loading = ref(true);
const preferredPlatform = ref<Platform>(getOnlineRoutingPreferences().preferredPlatform);

/** 当前有持久登录账号的平台 */
const signedInPlatforms = computed(() =>
  ALL_PLATFORMS.filter((platform) => dataStore.getPlatformProfile(platform) !== null),
);

/** 平台选择器选项，只包含已经登录的平台 */
const options = computed<SSelectOption[]>(() =>
  signedInPlatforms.value.map((platform) => ({
    value: platform,
    label: t(`settings.platformLogin.platform.${platform}`),
  })),
);

/** 已登录选项发生变化后收起失效选择，不把未登录平台展示成当前值 */
const reconcileSelection = (): void => {
  if (loading.value) return;
  if (signedInPlatforms.value.includes(preferredPlatform.value)) return;
  const next = signedInPlatforms.value[0];
  if (next) setOnlineRoutingPreferences({ preferredPlatform: next });
};

watch(signedInPlatforms, reconcileSelection);
watch(preferredPlatform, (next) => {
  if (signedInPlatforms.value.includes(next)) {
    setOnlineRoutingPreferences({ preferredPlatform: next });
  }
});

/**
 * 选择在线功能统一使用的平台
 * @param value - 选择器提交的平台值
 */
const handleChange = (value: string | number | boolean): void => {
  if (typeof value !== "string" || !signedInPlatforms.value.includes(value as Platform)) return;
  preferredPlatform.value = value as Platform;
};

/** 平台账号卡片可能尚未完成刷新，这里主动同步后再启用选择 */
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
  loading.value = false;
  reconcileSelection();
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
        :model-value="
          options.some((item) => item.value === preferredPlatform) ? preferredPlatform : ''
        "
        :options="options"
        :disabled="loading || options.length === 0"
        :placeholder="
          loading
            ? t('settings.platformLogin.preferredPlatform.loading')
            : t('settings.platformLogin.preferredPlatform.empty')
        "
        @update:model-value="handleChange"
      />
    </div>
  </div>
</template>
