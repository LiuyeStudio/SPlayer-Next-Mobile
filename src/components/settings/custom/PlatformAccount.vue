<script setup lang="ts">
import { useDataStore } from "@/stores/data";
import { toast } from "@/composables/useToast";
import PlatformMark from "@/components/common/PlatformMark.vue";
import { getPlatformAccountAdapter, type PlatformLoginFeedback } from "@/apis/login/platform";
import { invalidatePlatformAccount, refreshPlatformAccount } from "@/platform/online/accountSync";
import { LOGIN_ERROR } from "@/platform/android/online/login-errors";
import {
  describePlatformLoginFailure,
  type PlatformLoginNoticeStage,
} from "@/utils/platformLoginFeedback";
import type { Platform } from "@shared/types/platform";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();
const dataStore = useDataStore();

const props = defineProps<{ platform: Platform }>();
const adapter = computed(() => getPlatformAccountAdapter(props.platform));
const platformName = computed(() => t(adapter.value.displayNameKey));

const profile = computed(() => dataStore.getPlatformProfile(props.platform));
const loggingIn = ref(false);
const confirmOpen = ref(false);
const cookieModalOpen = ref(false);
const cookieSubmitting = ref(false);
const manualCookie = ref("");
const loginNotice = ref("");
const loginNativeMessage = ref("");
const loginNoticeStage = ref<PlatformLoginNoticeStage>("error");
const cookieNotice = ref("");
const cookieNativeMessage = ref("");
const cookieNoticeStage = ref<PlatformLoginNoticeStage>("error");
let webLoginRequest = 0;
let cookieRequest = 0;

/** 清除卡片上的网页登录反馈 */
const clearLoginFeedback = (): void => {
  loginNotice.value = "";
  loginNativeMessage.value = "";
  loginNoticeStage.value = "error";
};

/** 清除 Cookie 弹窗内的登录反馈 */
const clearCookieFeedback = (): void => {
  cookieNotice.value = "";
  cookieNativeMessage.value = "";
  cookieNoticeStage.value = "error";
};

/**
 * 展示网页登录失败反馈，保留卡片上的重试入口
 * @param feedback - 适配器返回的登录结果
 */
const showLoginFailure = (feedback: PlatformLoginFeedback): void => {
  const notice = describePlatformLoginFailure(feedback, platformName.value);
  const message = t(notice.textKey, notice.params);
  loginNoticeStage.value = notice.stage;
  loginNotice.value = message;
  loginNativeMessage.value = notice.stage === "canceled" ? "" : notice.nativeMessage;
  if (notice.stage === "canceled") toast.info(message);
  else if (notice.stage === "timeout") toast.warning(message);
  else toast.error(message);
};

/**
 * 展示 Cookie 登录失败反馈，保留弹窗内的重试入口
 * @param feedback - 适配器返回的登录结果
 */
const showCookieFailure = (feedback: PlatformLoginFeedback): void => {
  const notice = describePlatformLoginFailure(feedback, platformName.value);
  const message = t(notice.textKey, notice.params);
  cookieNoticeStage.value = notice.stage;
  cookieNotice.value = message;
  cookieNativeMessage.value = notice.nativeMessage;
  if (notice.stage === "canceled") toast.info(message);
  else if (notice.stage === "timeout") toast.warning(message);
  else toast.error(message);
};

/** 展示旧适配器返回的 Cookie 无效提示 */
const showInvalidCookie = (): void => {
  const message = t("settings.platformLogin.toast.cookieInvalid");
  cookieNoticeStage.value = "error";
  cookieNotice.value = message;
  cookieNativeMessage.value = "";
  toast.error(message);
};

watch(cookieModalOpen, (val) => {
  if (!val) {
    cookieRequest += 1;
    manualCookie.value = "";
    cookieSubmitting.value = false;
  } else {
    clearCookieFeedback();
  }
});

onBeforeUnmount(() => {
  webLoginRequest += 1;
  cookieRequest += 1;
});

/** 刷新登录状态并同步 Store */
const refresh = async (): Promise<void> => {
  await refreshPlatformAccount(props.platform);
};

onMounted(refresh);

/** 发起网页登录 */
const handleLogin = async (): Promise<void> => {
  if (loggingIn.value) return;
  const request = ++webLoginRequest;
  loggingIn.value = true;
  clearLoginFeedback();
  try {
    let feedback: PlatformLoginFeedback | undefined;
    if (adapter.value.openWebLoginDetailed) {
      feedback = await adapter.value.openWebLoginDetailed();
    } else if (adapter.value.openWebLogin) {
      const ok = await adapter.value.openWebLogin();
      if (request !== webLoginRequest) return;
      feedback = ok ? { ok: true } : { ok: false, error: LOGIN_ERROR.network };
    } else {
      return;
    }
    if (request !== webLoginRequest) return;
    const ok = feedback.ok;
    if (ok) {
      await refresh();
      if (request !== webLoginRequest) return;
      if (profile.value) {
        toast.success(
          t("settings.platformLogin.toast.loginSuccess", {
            name: platformName.value,
            user: profile.value.nickname,
          }),
        );
      } else {
        showLoginFailure({ ok: false });
      }
    } else {
      showLoginFailure(feedback);
    }
  } catch (err) {
    if (request !== webLoginRequest) return;
    showLoginFailure({ ok: false });
    console.error("平台登录异常", err instanceof Error ? err.name : "unknown");
  } finally {
    if (request === webLoginRequest) loggingIn.value = false;
  }
};

/**
 * 断开连接 / 登出
 *
 * 适配器的 logout 只做一件事：`window.api.apis.clearSession(platform)`，
 * 主进程清 SQLite 会话、Android 清持久罐对应域，断连后不需要再补清 cookie
 */
const handleDisconnect = async (): Promise<void> => {
  confirmOpen.value = false;
  await adapter.value.logout();
  invalidatePlatformAccount(props.platform);
  toast.success(t("settings.platformLogin.toast.logoutDone", { name: platformName.value }));
};

/** 手动输入 Cookie 提交 */
const handleManualCookieSubmit = async (): Promise<void> => {
  const cookieStr = manualCookie.value.trim();
  if (!cookieStr || cookieSubmitting.value) return;

  const request = ++cookieRequest;
  cookieSubmitting.value = true;
  clearCookieFeedback();
  try {
    if (adapter.value.setCookieDetailed) {
      const feedback = await adapter.value.setCookieDetailed(cookieStr);
      if (request !== cookieRequest) return;
      if (!feedback.ok) {
        showCookieFailure(feedback);
        return;
      }
    } else if (adapter.value.setCookie) {
      const ok = await adapter.value.setCookie(cookieStr);
      if (request !== cookieRequest) return;
      if (!ok) {
        showInvalidCookie();
        return;
      }
    } else {
      return;
    }

    const latest = await adapter.value.fetchProfile();
    if (request !== cookieRequest) return;
    if (latest) {
      dataStore.setPlatformProfile(props.platform, latest);
      cookieModalOpen.value = false;
      manualCookie.value = "";
      toast.success(t("settings.platformLogin.toast.cookieSuccess", { name: platformName.value }));
    } else {
      await adapter.value.logout();
      if (request !== cookieRequest) return;
      dataStore.clearPlatformProfile(props.platform);
      showInvalidCookie();
    }
  } catch (err) {
    if (request !== cookieRequest) return;
    showInvalidCookie();
    console.error("平台 Cookie 登录异常", err instanceof Error ? err.name : "unknown");
  } finally {
    if (request === cookieRequest) cookieSubmitting.value = false;
  }
};
</script>

<template>
  <div v-bind="$attrs" class="flex flex-col gap-3">
    <div
      class="flex items-center justify-between gap-4 rounded-xl bg-surface-panel border border-solid border-outline-variant/15 px-4 py-3.5 lt-md:flex-col lt-md:items-stretch"
    >
      <div class="flex items-center gap-3 min-w-0 flex-1">
        <span
          v-if="profile?.avatarUrl"
          class="size-10 rounded-full overflow-hidden bg-on-surface/10 flex items-center justify-center shrink-0 border border-solid border-outline-variant/20"
        >
          <img
            :src="profile.avatarUrl"
            alt="avatar"
            class="size-full object-cover"
            referrerpolicy="no-referrer"
          />
        </span>
        <div
          v-else
          class="size-10 rounded-xl bg-on-surface/6 flex items-center justify-center text-on-surface-variant shrink-0"
        >
          <IconLucideMusic class="size-5" />
        </div>
        <div class="min-w-0">
          <div class="flex min-w-0 items-center gap-2 text-base">
            <PlatformMark :platform="props.platform" :size="20" class="shrink-0" />
            <STag v-if="!profile" size="small" class="shrink-0">{{ platformName }}</STag>
            <span v-if="profile" class="truncate">{{ profile.nickname }}</span>
            <STag v-if="profile?.isVip" size="small" round>VIP</STag>
          </div>
        </div>
      </div>

      <div class="shrink-0 flex flex-wrap items-center gap-2">
        <template v-if="profile">
          <SButton variant="secondary" size="small" type="error" @click="confirmOpen = true">
            <template #icon>
              <IconLucideUnplug class="size-4" />
            </template>
            {{ t("settings.platformLogin.logout") }}
          </SButton>
        </template>
        <template v-else>
          <SButton
            v-if="adapter.setCookie"
            variant="secondary"
            size="small"
            @click="cookieModalOpen = true"
          >
            <template #icon>
              <IconLucideKey class="size-3.5" />
            </template>
            {{ t("settings.platformLogin.manualCookie") }}
          </SButton>

          <SButton
            v-if="adapter.openWebLogin"
            variant="secondary"
            size="small"
            type="primary"
            :loading="loggingIn"
            @click="handleLogin"
          >
            <template #icon>
              <IconLucideLogIn class="size-4" />
            </template>
            {{ t("settings.platformLogin.loginWeb") }}
          </SButton>
        </template>
      </div>
    </div>

    <p
      v-if="loginNotice"
      :role="loginNoticeStage === 'error' ? 'alert' : 'status'"
      :class="
        loginNoticeStage === 'error'
          ? 'text-red-500/85'
          : loginNoticeStage === 'timeout'
            ? 'text-amber-500'
            : 'text-on-surface-variant'
      "
      class="px-1 text-xs"
    >
      {{ loginNotice }}
      <span v-if="loginNativeMessage">（{{ loginNativeMessage }}）</span>
    </p>

    <!-- 退出确认弹窗 -->
    <SDialog
      v-model:open="confirmOpen"
      :title="t('settings.platformLogin.logoutTitle', { name: platformName })"
      width="400px"
    >
      <p class="text-sm text-on-surface-variant">
        {{
          t("settings.platformLogin.logoutConfirm", {
            name: platformName,
            user: profile?.nickname || "",
          })
        }}
      </p>
      <template #footer="{ close }">
        <SButton variant="tertiary" @click="close">{{ t("common.cancel") }}</SButton>
        <SButton variant="secondary" type="error" @click="handleDisconnect">
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>

    <!-- 手动输入 Cookie -->
    <SDialog
      v-model:open="cookieModalOpen"
      :title="t('settings.platformLogin.cookieTitle', { name: platformName })"
      width="450px"
    >
      <div class="flex flex-col gap-3 py-1">
        <SInput
          v-model="manualCookie"
          type="textarea"
          :rows="4"
          clearable
          :disabled="cookieSubmitting"
          :placeholder="t('settings.platformLogin.cookiePlaceholder')"
        />
        <p
          v-if="cookieNotice"
          :role="cookieNoticeStage === 'error' ? 'alert' : 'status'"
          :class="
            cookieNoticeStage === 'error'
              ? 'text-red-500/85'
              : cookieNoticeStage === 'timeout'
                ? 'text-amber-500'
                : 'text-on-surface-variant'
          "
          class="text-xs"
        >
          {{ cookieNotice }}
          <span v-if="cookieNativeMessage">（{{ cookieNativeMessage }}）</span>
        </p>
      </div>
      <template #footer="{ close }">
        <SButton variant="tertiary" :disabled="cookieSubmitting" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton type="primary" :loading="cookieSubmitting" @click="handleManualCookieSubmit">
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>
  </div>
</template>
