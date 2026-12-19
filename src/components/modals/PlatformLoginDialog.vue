<script setup lang="ts">
import type { Platform, PlatformProfile } from "@shared/types/platform";
import type { PlatformLoginUiStage } from "@shared/types/platformLogin";
import type { PlatformLoginFeedback, QrLoginOption } from "@/apis/login/platform";
import { getPlatformAccountAdapter } from "@/apis/login/platform";
import { toast } from "@/composables/useToast";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { invalidatePlatformAccount, refreshPlatformAccount } from "@/platform/online/accountSync";
import { PLATFORM_THEME } from "@/platform/theme";
import { describePlatformLoginFailure } from "@/utils/platformLoginFeedback";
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

const loginStage = ref<PlatformLoginUiStage>("idle");
const loginNotice = ref("");
const loginNativeMessage = ref("");
const cookieDialogOpen = ref(false);
const cookieInput = ref("");
const cookieSubmitting = ref(false);
const activeQrOption = ref<QrLoginOption | null>(null);
/** 当前弹窗异步操作编号，关闭、切换平台或卸载后使迟到结果失效 */
let requestId = 0;

/** 网页登录进行中的阶段，按钮与关闭操作据此保持加载态 */
const BUSY_LOGIN_STAGES: readonly PlatformLoginUiStage[] = [
  "opening",
  "awaiting-user",
  "returning",
  "verifying",
];

/** 网页登录是否仍在进行 */
const webLoginLoading = computed(() => BUSY_LOGIN_STAGES.includes(loginStage.value));

/** 加载阶段对应的明确提示，避免仅展示转圈 */
const loginStageText = computed(() => {
  switch (loginStage.value) {
    case "opening":
      return t("settings.platformLogin.stages.opening", { name: platformName.value });
    case "awaiting-user":
      return t("settings.platformLogin.stages.awaitingUser", { name: platformName.value });
    case "returning":
      return t("settings.platformLogin.stages.returning", { name: platformName.value });
    case "verifying":
      return t("settings.platformLogin.stages.verifying", { name: platformName.value });
    default:
      return "";
  }
});

/** 出错时的内联状态样式 */
const loginNoticeClass = computed(() => {
  if (loginStage.value === "canceled") return "text-on-surface-variant/70";
  if (loginStage.value === "timeout") return "text-amber-500";
  return "text-red-500/85";
});

/** 错误与超时使用 alert，其余状态使用 status */
const loginNoticeRole = computed(() =>
  loginStage.value === "error" || loginStage.value === "timeout" ? "alert" : "status",
);

/** 适配器提供的扫码入口，多个入口时按原标签展示 */
const qrOptions = computed<QrLoginOption[]>(() => {
  const { qrLoginOptions, qrLogin } = adapter.value;
  if (qrLoginOptions?.length) return qrLoginOptions;
  return qrLogin
    ? [{ key: "default", labelKey: "settings.platformLogin.loginQr", adapter: qrLogin }]
    : [];
});

/** 是否还存在网页登录之外的方式 */
const hasOtherLoginMethods = computed(() =>
  Boolean(adapter.value.setCookie || qrOptions.value.length > 0),
);

/** 失败或 QQ 人机验证场景下明确指向其他可用方式 */
const alternativeHint = computed(() => {
  if (
    props.platform === "qqmusic" &&
    adapter.value.setCookie &&
    qrOptions.value.some((option) => option.key === "wx")
  ) {
    return t("settings.platformLogin.alternatives.qq");
  }
  if (
    hasOtherLoginMethods.value &&
    (loginStage.value === "timeout" || loginStage.value === "error")
  ) {
    return t("settings.platformLogin.alternatives.generic", { name: platformName.value });
  }
  return "";
});

const qrDialogOpen = computed({
  get: () => activeQrOption.value !== null,
  set: (open: boolean) => {
    if (!open) activeQrOption.value = null;
  },
});

/** 清理网页登录的提示状态 */
const clearLoginNotice = (): void => {
  loginNotice.value = "";
  loginNativeMessage.value = "";
};

/** 清理临时输入与加载状态 */
const resetTransient = (): void => {
  requestId += 1;
  loginStage.value = "idle";
  clearLoginNotice();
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
onBeforeUnmount(() => {
  requestId += 1;
});

/**
 * 将网页登录失败反馈展示在弹窗内并保留重试入口
 * @param feedback - 登录失败反馈
 */
const showWebLoginFailure = (feedback: PlatformLoginFeedback): void => {
  const notice = describePlatformLoginFailure(feedback, platformName.value);
  loginStage.value = notice.stage;
  loginNotice.value = t(notice.textKey, notice.params);
  loginNativeMessage.value = notice.stage === "canceled" ? "" : notice.nativeMessage;
  if (notice.stage === "canceled") toast.info(loginNotice.value);
  else if (notice.stage === "timeout") toast.warning(loginNotice.value);
  else toast.error(loginNotice.value);
};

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

/** 打开平台官方网页登录，按终态展示反馈并在成功后刷新账号资料 */
const handleWebLogin = async (): Promise<void> => {
  if (webLoginLoading.value) return;
  const openDetailed = adapter.value.openWebLoginDetailed;
  const openLegacy = adapter.value.openWebLogin;
  if (!openDetailed && !openLegacy) return;
  const request = ++requestId;
  clearLoginNotice();
  loginStage.value = "opening";
  try {
    const pending: Promise<PlatformLoginFeedback> = openDetailed
      ? openDetailed()
      : openLegacy!().then((opened) =>
          opened
            ? { ok: true }
            : { ok: false, error: "login-failed", status: "error", reason: "bridge-error" },
        );
    loginStage.value = "awaiting-user";
    const feedback = await pending;
    if (request !== requestId || !props.open) return;
    if (!feedback.ok) {
      showWebLoginFailure(feedback);
      return;
    }
    loginStage.value = "verifying";
    const profile = await refreshPlatformAccount(props.platform);
    if (request !== requestId || !props.open) return;
    if (!profile) {
      loginStage.value = "error";
      loginNotice.value = t("settings.platformLogin.notice.profileUnavailable", {
        name: platformName.value,
      });
      toast.error(t("settings.platformLogin.toast.loginFailed", { name: platformName.value }));
      return;
    }
    loginStage.value = "success";
    finishLogin(profile);
  } catch {
    if (request !== requestId || !props.open) return;
    loginStage.value = "error";
    loginNotice.value = t("settings.platformLogin.notice.bridgeError");
    loginNativeMessage.value = "";
    toast.error(loginNotice.value);
  }
};

/** 提交手动输入的 Cookie，按详细反馈提示并在成功后保存资料 */
const submitCookie = async (): Promise<void> => {
  const currentAdapter = adapter.value;
  const cookie = cookieInput.value.trim();
  if (!cookie || cookieSubmitting.value || !currentAdapter.setCookie) return;
  const request = ++requestId;
  cookieSubmitting.value = true;
  try {
    let feedback: PlatformLoginFeedback = { ok: true };
    const saveDetailed = currentAdapter.setCookieDetailed;
    if (saveDetailed) {
      feedback = await saveDetailed(cookie);
    } else if (!(await currentAdapter.setCookie(cookie))) {
      if (request !== requestId || !props.open) return;
      toast.error(t("settings.platformLogin.toast.cookieInvalid"));
      return;
    }
    if (request !== requestId || !props.open) return;
    if (!feedback.ok) {
      const notice = describePlatformLoginFailure(feedback, platformName.value);
      const message = t(notice.textKey, notice.params);
      toast.error(notice.nativeMessage ? `${message}（${notice.nativeMessage}）` : message);
      return;
    }
    const profile = await currentAdapter.fetchProfile();
    if (request !== requestId || !props.open) return;
    if (profile) {
      dataStore.setPlatformProfile(props.platform, profile);
      cookieInput.value = "";
      finishLogin(profile);
      return;
    }
    await currentAdapter.logout().catch(() => {
      console.error("[platform] 清理无效 Cookie 失败");
    });
    if (request !== requestId || !props.open) return;
    invalidatePlatformAccount(props.platform);
    toast.error(t("settings.platformLogin.toast.cookieInvalid"));
  } catch {
    if (request !== requestId || !props.open) return;
    console.error(`[platform] Cookie 登录发生异常: ${props.platform}`);
    toast.error(t("settings.platformLogin.toast.cookieInvalid"));
  } finally {
    if (request === requestId) cookieSubmitting.value = false;
  }
};

/** 扫码确认后刷新账号资料并关闭弹窗 */
const handleQrSuccess = async (): Promise<void> => {
  const request = ++requestId;
  const profile = await refreshPlatformAccount(props.platform);
  if (request !== requestId || !props.open) return;
  finishLogin(profile);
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
        <div class="text-lg font-semibold text-on-surface">{{ platformName }}</div>
        <span class="h-1 w-8 rounded-full" :style="{ backgroundColor: theme.color }" />
        <div class="text-xs leading-5 text-on-surface-variant/70">
          {{ t("settings.platformLogin.chooseLoginMethod") }}
        </div>
      </div>
      <div class="flex w-full flex-col gap-3 pt-2">
        <div
          v-if="loginNotice"
          class="rounded-xl bg-on-surface/5 px-3 py-2 text-xs leading-5"
          :class="loginNoticeClass"
          :role="loginNoticeRole"
          aria-live="polite"
          data-login-feedback
        >
          <p>{{ loginNotice }}</p>
          <p v-if="loginNativeMessage" class="mt-1 opacity-80">{{ loginNativeMessage }}</p>
        </div>
        <SButton
          v-if="adapter.openWebLogin || adapter.openWebLoginDetailed"
          type="primary"
          block
          class="mt-1"
          :loading="webLoginLoading"
          :disabled="webLoginLoading"
          @click="handleWebLogin"
        >
          {{
            webLoginLoading
              ? loginStageText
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
        <p
          v-if="alternativeHint"
          class="text-xs leading-5 text-on-surface-variant/70"
          data-login-alternatives
        >
          {{ alternativeHint }}
        </p>
        <p
          v-if="adapter.localCredentialOnly"
          class="text-xs leading-5 text-on-surface/45"
          data-login-local-credential
        >
          {{ t("settings.platformLogin.localCredentialHint") }}
        </p>
      </div>
    </div>
    <template #footer="{ close }">
      <SButton variant="tertiary" class="mx-auto" @click="close">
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
        <div class="text-lg font-semibold text-on-surface">{{ platformName }}</div>
        <div class="text-xs text-on-surface-variant/70">
          {{
            activeQrOption?.labelKey
              ? t(activeQrOption.labelKey)
              : t("settings.platformLogin.qrTitle")
          }}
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
