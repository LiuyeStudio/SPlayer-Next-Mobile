<script setup lang="ts">
import type { Platform, PlatformProfile } from "@shared/types/platform";
import type { QrLoginOption } from "@/apis/login/platform";
import { getPlatformAccountAdapter } from "@/apis/login/platform";
import { toast } from "@/composables/useToast";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { invalidatePlatformAccount, refreshPlatformAccount } from "@/platform/online/accountSync";
import { PLATFORM_THEME } from "@/platform/theme";
import { useDataStore } from "@/stores/data";
import PlatformMark from "@/components/common/PlatformMark.vue";
import IconLucideKeyRound from "~icons/lucide/key-round";
import IconLucideQrCode from "~icons/lucide/qr-code";
import IconLucideX from "~icons/lucide/x";

const props = defineProps<{
  open: boolean;
  platform: Platform;
}>();
const emit = defineEmits<{
  "update:open": [value: boolean];
  /** 登录成功并已同步账号资料 */
  success: [];
}>();

const { t } = useI18n();
const { isCompact } = useResponsiveLayout();
const dataStore = useDataStore();

const adapter = computed(() => getPlatformAccountAdapter(props.platform));
const platformName = computed(() => t(adapter.value.displayNameKey));
const theme = computed(() => PLATFORM_THEME[props.platform]);

const webLoginLoading = ref(false);
const cookieDialogOpen = ref(false);
const cookieInput = ref("");
const cookieSubmitting = ref(false);
const activeQrOption = ref<QrLoginOption | null>(null);

/** 适配器提供的扫码入口，多个入口时按原标签展示 */
const qrOptions = computed<QrLoginOption[]>(() => {
  const { qrLoginOptions, qrLogin } = adapter.value;
  if (qrLoginOptions?.length) return qrLoginOptions;
  return qrLogin
    ? [{ key: "default", labelKey: "settings.platformLogin.loginQr", adapter: qrLogin }]
    : [];
});

const qrDialogOpen = computed({
  get: () => activeQrOption.value !== null,
  set: (open: boolean) => {
    if (!open) activeQrOption.value = null;
  },
});

/** 清理临时输入与加载状态 */
const resetTransient = (): void => {
  webLoginLoading.value = false;
  cookieDialogOpen.value = false;
  cookieInput.value = "";
  cookieSubmitting.value = false;
  activeQrOption.value = null;
};

watch(
  () => props.open,
  (open) => {
    if (!open) resetTransient();
  },
);
watch(() => props.platform, resetTransient);

/**
 * 同步登录结果并关闭弹窗
 * @param profile - 登录后的平台资料
 * @returns 是否已取得账号资料
 */
const finishLogin = (profile: PlatformProfile | null): boolean => {
  if (!profile) {
    toast.error(t("settings.platformLogin.toast.loginFailed", { name: platformName.value }));
    return false;
  }
  toast.success(
    t("settings.platformLogin.toast.loginSuccess", {
      name: platformName.value,
      user: profile.nickname,
    }),
  );
  cookieDialogOpen.value = false;
  activeQrOption.value = null;
  emit("success");
  emit("update:open", false);
  return true;
};

/** 打开平台官方网页登录，返回后刷新账号资料 */
const handleWebLogin = async (): Promise<void> => {
  if (webLoginLoading.value) return;
  const openWebLogin = adapter.value.openWebLogin;
  if (!openWebLogin) return;
  webLoginLoading.value = true;
  try {
    const opened = await openWebLogin();
    if (!opened) return;
    finishLogin(await refreshPlatformAccount(props.platform));
  } catch (error) {
    console.error("[platform] 网页登录失败", error);
    toast.error(t("settings.platformLogin.toast.loginFailed", { name: platformName.value }));
  } finally {
    webLoginLoading.value = false;
  }
};

/** 提交手动输入的 Cookie，成功后保存资料 */
const submitCookie = async (): Promise<void> => {
  const currentAdapter = adapter.value;
  const cookie = cookieInput.value.trim();
  if (!cookie || cookieSubmitting.value || !currentAdapter.setCookie) return;
  cookieSubmitting.value = true;
  try {
    const saved = await currentAdapter.setCookie(cookie);
    if (!saved) {
      toast.error(t("settings.platformLogin.toast.cookieInvalid"));
      return;
    }
    const profile = await currentAdapter.fetchProfile();
    if (profile) {
      dataStore.setPlatformProfile(props.platform, profile);
      cookieInput.value = "";
      finishLogin(profile);
      return;
    }
    await currentAdapter.logout().catch((error) => {
      console.error("[platform] 清理无效 Cookie 失败", error);
    });
    invalidatePlatformAccount(props.platform);
    toast.error(t("settings.platformLogin.toast.cookieInvalid"));
  } catch (error) {
    console.error("[platform] Cookie 登录失败", error);
    toast.error(t("settings.platformLogin.toast.cookieInvalid"));
  } finally {
    cookieSubmitting.value = false;
  }
};

/** 扫码确认后刷新账号资料并关闭弹窗 */
const handleQrSuccess = async (): Promise<void> => {
  finishLogin(await refreshPlatformAccount(props.platform));
};
</script>

<template>
  <SDialog
    :open="open"
    :fullscreen="isCompact"
    :closable="false"
    width="380px"
    @update:open="emit('update:open', $event)"
  >
    <div
      class="flex flex-col items-center gap-4 py-3 lt-compact:min-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-7rem)] lt-compact:justify-center"
      :data-platform="platform"
    >
      <div class="flex flex-col items-center gap-2 text-center">
        <PlatformMark :platform="platform" :size="52" />
        <div class="text-xl font-semibold text-on-surface">
          {{ t("settings.platformLogin.title", { name: platformName }) }}
        </div>
        <span class="h-1 w-8 rounded-full" :style="{ backgroundColor: theme.color }" />
        <div class="text-xs leading-5 text-on-surface-variant/70">
          {{ t("settings.platformLogin.desc") }}
        </div>
      </div>
      <div class="flex w-full flex-col gap-3 pt-2">
        <div class="text-xs leading-5 text-on-surface/45">
          {{ t("settings.platformLogin.loginWebTip", { name: platformName }) }}
        </div>
        <SButton
          v-if="adapter.openWebLogin"
          type="primary"
          block
          class="mt-1"
          :loading="webLoginLoading"
          :disabled="webLoginLoading"
          @click="handleWebLogin"
        >
          {{
            webLoginLoading
              ? t("settings.platformLogin.loggingIn", { name: platformName })
              : t("settings.platformLogin.openWebLogin", { name: platformName })
          }}
        </SButton>
        <div
          v-if="adapter.setCookie || qrOptions.length > 0"
          class="flex flex-wrap items-center justify-center gap-2"
        >
          <SButton
            v-if="adapter.setCookie"
            variant="ghost"
            size="small"
            :disabled="webLoginLoading"
            @click="cookieDialogOpen = true"
          >
            <template #icon><IconLucideKeyRound /></template>
            {{ t("settings.platformLogin.manualCookie") }}
          </SButton>
          <SButton
            v-for="option in qrOptions"
            :key="option.key"
            variant="ghost"
            size="small"
            :disabled="webLoginLoading"
            @click="activeQrOption = option"
          >
            <template #icon><IconLucideQrCode /></template>
            {{ option.labelKey ? t(option.labelKey) : t("settings.platformLogin.loginQr") }}
          </SButton>
        </div>
      </div>
    </div>
    <template #footer="{ close }">
      <SButton variant="tertiary" class="mx-auto" :disabled="webLoginLoading" @click="close">
        <template #icon><IconLucideX /></template>
        {{ t("common.cancel") }}
      </SButton>
    </template>
  </SDialog>

  <SDialog
    v-model:open="cookieDialogOpen"
    :title="t('settings.platformLogin.cookieTitle', { name: platformName })"
    width="450px"
  >
    <div class="flex flex-col gap-3 py-1">
      <p class="text-xs leading-5 text-on-surface-variant/70">
        {{ t("settings.platformLogin.cookieHint", { name: platformName }) }}
      </p>
      <SInput
        v-model="cookieInput"
        type="textarea"
        :rows="4"
        clearable
        :disabled="cookieSubmitting"
        :placeholder="t('settings.platformLogin.cookiePlaceholder')"
      />
    </div>
    <template #footer="{ close }">
      <SButton variant="tertiary" :disabled="cookieSubmitting" @click="close">
        {{ t("common.cancel") }}
      </SButton>
      <SButton
        type="primary"
        :loading="cookieSubmitting"
        :disabled="!cookieInput.trim()"
        @click="submitCookie"
      >
        {{ t("common.confirm") }}
      </SButton>
    </template>
  </SDialog>

  <SDialog v-if="activeQrOption" v-model:open="qrDialogOpen" :closable="false" width="380px">
    <div class="flex flex-col items-center gap-4 py-3">
      <div class="flex flex-col items-center gap-2 text-center">
        <PlatformMark :platform="platform" :size="52" />
        <div class="text-xl font-semibold text-on-surface">
          {{ t("settings.platformLogin.title", { name: platformName }) }}
        </div>
        <div class="text-xs text-on-surface-variant/70">
          {{ t("settings.platformLogin.loginQr") }}
        </div>
      </div>
      <QrLoginPanel
        :key="activeQrOption.key"
        :active="qrDialogOpen"
        :adapter="activeQrOption.adapter"
        @success="handleQrSuccess"
      />
    </div>
    <template #footer="{ close }">
      <SButton variant="tertiary" class="mx-auto" @click="close">
        <template #icon><IconLucideX /></template>
        {{ t("common.cancel") }}
      </SButton>
    </template>
  </SDialog>
</template>
