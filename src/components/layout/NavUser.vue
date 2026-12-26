<script setup lang="ts">
import { useUserStore } from "@/stores/user";
import { useUpdateStore } from "@/stores/update";
import { useDownloadStore } from "@/stores/download";
import { useCollectionScope } from "@/composables/useCollectionScope";
import { useCurrentPlatformAccount } from "@/composables/useCurrentPlatformAccount";
import { invalidatePlatformAccount } from "@/platform/online/accountSync";
import { dialog } from "@/composables/useDialog";
import { toast } from "@/composables/useToast";
import { platform as runtimePlatform } from "@/platform/capabilities";
import PlatformMark from "@/components/common/PlatformMark.vue";
import vipImg from "@/assets/images/vip.png";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideUserRound from "~icons/lucide/user-round";

const { t } = useI18n();
const router = useRouter();
const user = useUserStore();
const update = useUpdateStore();
const downloadStore = useDownloadStore();
const {
  platform: accountPlatform,
  profile: accountProfile,
  isLoggedIn: accountLoggedIn,
  adapter: accountAdapter,
} = useCurrentPlatformAccount();
const isAndroid = runtimePlatform === "android";

/** 当前展示账号是否已登录，Android 以 data store 的同步资料为准 */
const isLoggedIn = computed(() => (isAndroid ? accountLoggedIn.value : user.isLoggedIn));

const loginOpen = ref(false);
const popoverOpen = ref(false);
const logoutLoading = ref(false);

/** 启动、恢复窗口及可见期间校验凭据 */
onMounted(() => {
  void user.fetchStatus();
});
useEventListener(window, "focus", () => {
  if (user.isLoggedIn) void user.fetchStatus();
});
useIntervalFn(
  () => {
    if (document.visibilityState === "visible" && user.isLoggedIn) {
      void user.fetchStatus(false);
    }
  },
  5 * 60 * 1000,
);

/**
 * 网易云增强资料仅在 data store 与 user store 指向同一账号时展示
 * 避免把上一个网易云账号的等级、签名和收藏数显示给当前平台
 */
const enrichedNetease = computed(() => {
  if (!isAndroid || accountPlatform.value !== "netease" || !user.isLoggedIn) return false;
  const currentProfile = accountProfile.value;
  const neteaseProfile = user.profile;
  return (
    currentProfile !== null &&
    neteaseProfile !== null &&
    String(currentProfile.userId) === String(neteaseProfile.userId)
  );
});

/** 当前展示的账号基础资料，Android 以 data store 的平台资料为准 */
const displayProfile = computed(() => {
  if (!isAndroid) {
    return user.profile
      ? { nickname: user.profile.nickname, avatarUrl: user.profile.avatarUrl }
      : null;
  }
  const currentProfile = accountProfile.value;
  return currentProfile
    ? { nickname: currentProfile.nickname, avatarUrl: currentProfile.avatarUrl }
    : null;
});

/** 当前账号的在线平台名称 */
const platformName = computed(() => t(`settings.platformLogin.platform.${accountPlatform.value}`));

/** 是否展示 VIP 标识，Android 只采用当前平台资料 */
const isVip = computed(() => {
  if (!isAndroid) return !!user.profile?.vipType && user.profile.vipType !== 0;
  return accountProfile.value?.isVip === true;
});

/** 账号等级仅对已对齐的网易云资料可见 */
const accountLevel = computed(() => {
  if (!isAndroid) return user.level;
  return enrichedNetease.value ? user.level : undefined;
});

/** 账号签名仅对桌面网易云或已对齐的网易云资料可见 */
const signature = computed(() => {
  if (!isAndroid) return user.profile?.signature;
  return enrichedNetease.value ? user.profile?.signature : undefined;
});

/** 收藏计数，Android 非网易云或资料未对齐时不展示网易云收藏 */
const stats = computed(() => {
  if (isAndroid && !enrichedNetease.value) return [];
  return [
    {
      key: "playlist" as const,
      label: t("collection.playlist"),
      icon: markRaw(IconLucideListMusic),
      value:
        (user.subcount.createdPlaylistCount || 0) + (user.subcount.subPlaylistCount || 0) ||
        user.playlists.length,
    },
    {
      key: "album" as const,
      label: t("collection.album"),
      icon: markRaw(IconLucideDisc3),
      value: user.albums.length,
    },
    {
      key: "artist" as const,
      label: t("artist.label"),
      icon: markRaw(IconLucideUserRound),
      value: user.subcount.artistCount ?? user.artists.length,
    },
  ];
});

const onTriggerClick = (): void => {
  if (!isLoggedIn.value) loginOpen.value = true;
};

/** 收藏计数跳转到对应分区页的云端侧 */
const STAT_TARGETS = {
  playlist: { scope: useCollectionScope("playlist"), path: "/playlists/local" },
  album: { scope: useCollectionScope("album"), path: "/albums/local" },
  artist: { scope: useCollectionScope("artist"), path: "/artists/local" },
};

const handleStatClick = (key: "playlist" | "album" | "artist"): void => {
  popoverOpen.value = false;
  STAT_TARGETS[key].scope.setScope("cloud");
  router.push(STAT_TARGETS[key].path);
};

const handleLogout = async (): Promise<void> => {
  popoverOpen.value = false;
  if (!isAndroid) {
    const ok = await dialog.confirm({
      title: t("login.logoutConfirmTitle"),
      content: t("login.logoutConfirmDesc"),
      type: "warning",
    });
    if (!ok) return;
    await user.logout();
    toast.success(t("login.logoutDone"));
    return;
  }
  const targetPlatform = accountPlatform.value;
  const targetAdapter = accountAdapter.value;
  const targetProfile = accountProfile.value;
  if (!targetAdapter || !targetProfile) return;
  const targetName = platformName.value;
  const ok = await dialog.confirm({
    title: t("settings.platformLogin.logoutTitle", { name: targetName }),
    content: t("settings.platformLogin.logoutConfirm", {
      name: targetName,
      user: targetProfile.nickname || t("login.unknownUser"),
    }),
    type: "warning",
  });
  if (!ok) return;
  logoutLoading.value = true;
  try {
    await targetAdapter.logout();
    invalidatePlatformAccount(targetPlatform);
    if (targetPlatform === "netease") await user.invalidateSession();
    toast.success(t("settings.platformLogin.toast.logoutDone", { name: targetName }));
  } catch (error) {
    console.error("[platform] 退出登录失败", error);
    toast.error(t("settings.platformLogin.toast.logoutFailed", { name: targetName }));
  } finally {
    logoutLoading.value = false;
  }
};

/** 网易云登录后同步 user store，以便展示等级与收藏等增强资料 */
const handleAccountSuccess = (): void => {
  if (accountPlatform.value === "netease") void user.fetchStatus();
};
</script>

<template>
  <!-- 歌曲下载角标，样式对齐右侧的应用更新下载图标 -->
  <span v-if="downloadStore.activeCount > 0" class="app-no-drag relative shrink-0">
    <SButton
      variant="tertiary"
      circle
      :size="40"
      :icon-size="20"
      :title="t('nav.download')"
      @click="router.push('/download?tab=active')"
    >
      <template #icon><IconLucideDownload /></template>
    </SButton>
    <span
      class="pointer-events-none absolute -top-0.5 -right-0.5 rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-on-primary tabular-nums"
    >
      {{ downloadStore.activeCount }}
    </span>
  </span>

  <span v-if="update.downloadIconVisible" class="app-no-drag relative shrink-0">
    <SButton
      variant="tertiary"
      circle
      :size="40"
      :icon-size="20"
      :title="t('update.openProgress')"
      @click="update.openProgress()"
    >
      <template #icon><IconLucideDownload /></template>
    </SButton>
    <span
      v-if="update.phase === 'downloading'"
      class="pointer-events-none absolute -top-0.5 -right-0.5 rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-on-primary tabular-nums"
    >
      {{ update.percent }}%
    </span>
  </span>

  <SPopover
    v-if="isLoggedIn"
    v-model:open="popoverOpen"
    trigger="click"
    align="end"
    content-class="w-40"
  >
    <template #trigger>
      <div
        class="app-no-drag inline-flex items-center gap-2 h-10 pl-1 pr-3 lt-sidebar:pr-1 rounded-full bg-on-surface/6 hover:bg-on-surface/10 transition-colors cursor-pointer select-none"
      >
        <span
          class="size-8 rounded-full overflow-hidden bg-on-surface/10 flex items-center justify-center"
        >
          <img
            v-if="displayProfile?.avatarUrl"
            :src="displayProfile.avatarUrl"
            alt="avatar"
            class="size-full object-cover"
            referrerpolicy="no-referrer"
          />
          <IconLucideUserRound v-else class="size-4 text-on-surface-variant" />
        </span>
        <span class="text-sm text-on-surface max-w-[7rem] truncate lt-sidebar:hidden">
          {{ displayProfile?.nickname || t("login.unknownUser") }}
        </span>
        <PlatformMark
          v-if="isAndroid"
          :platform="accountPlatform"
          :size="20"
          class="shrink-0 lt-sidebar:hidden"
        />
        <img v-if="isVip" :src="vipImg" alt="VIP" class="h-4 shrink-0 lt-sidebar:hidden" />
        <IconLucideChevronDown
          :class="[
            'size-3 text-on-surface-variant transition-transform duration-200 lt-sidebar:hidden',
            popoverOpen && 'rotate-180',
          ]"
        />
      </div>
    </template>

    <div class="flex flex-col items-center gap-2">
      <span
        class="size-12 rounded-full overflow-hidden bg-on-surface/10 flex items-center justify-center"
      >
        <img
          v-if="displayProfile?.avatarUrl"
          :src="displayProfile.avatarUrl"
          alt="avatar"
          class="size-full object-cover"
          referrerpolicy="no-referrer"
        />
        <IconLucideUserRound v-else class="size-5 text-on-surface-variant" />
      </span>
      <div v-if="isAndroid" class="flex max-w-full items-center justify-center gap-1.5">
        <PlatformMark :platform="accountPlatform" :size="16" />
        <span class="min-w-0 text-sm font-semibold text-on-surface truncate">
          {{ displayProfile?.nickname || t("login.unknownUser") }}
        </span>
      </div>
      <span v-else class="w-full text-sm font-semibold text-on-surface text-center truncate">
        {{ displayProfile?.nickname || t("login.unknownUser") }}
      </span>
      <div v-if="accountLevel !== undefined || isVip" class="flex items-center gap-1.5">
        <span
          v-if="accountLevel !== undefined"
          class="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none bg-amber-500/15 text-amber-600 dark:text-amber-400 tabular-nums"
        >
          Lv.{{ accountLevel }}
        </span>
        <img v-if="isVip" :src="vipImg" alt="VIP" class="h-4 shrink-0" />
      </div>
      <span v-if="signature" class="text-xs text-on-surface-variant text-center line-clamp-2">
        {{ signature }}
      </span>
      <!-- 收藏计数 -->
      <template v-if="stats.length > 0">
        <SDivider class="w-full" />
        <div class="w-full flex items-stretch justify-around gap-1">
          <div
            v-for="item in stats"
            :key="item.key"
            :title="item.label"
            class="group flex flex-1 flex-col items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors duration-200 hover:bg-on-surface/8 active:bg-on-surface/12"
            @click="handleStatClick(item.key)"
          >
            <component
              :is="item.icon"
              class="size-4 text-on-surface-variant/70 transition-colors duration-200 group-hover:text-primary"
            />
            <span
              class="text-sm font-semibold text-on-surface tabular-nums leading-none transition-colors duration-200 group-hover:text-primary"
            >
              {{ item.value }}
            </span>
          </div>
        </div>
      </template>
      <SDivider class="w-full" />
      <SButton
        variant="secondary"
        size="small"
        block
        :loading="logoutLoading"
        :disabled="logoutLoading"
        @click="handleLogout"
      >
        <template #icon><IconLucideLogOut /></template>
        {{ t(isAndroid ? "settings.platformLogin.logout" : "login.logout") }}
      </SButton>
    </div>
  </SPopover>

  <SButton v-else class="app-no-drag" variant="tertiary" :size="40" circle @click="onTriggerClick">
    <template #icon><IconLucideUserRound /></template>
  </SButton>

  <PlatformLoginDialog
    v-if="isAndroid"
    v-model:open="loginOpen"
    :platform="accountPlatform"
    @success="handleAccountSuccess"
  />
  <LoginDialog v-else v-model:open="loginOpen" />
</template>
