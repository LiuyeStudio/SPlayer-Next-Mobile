<script setup lang="ts">
import type { SMenuItem } from "@/components/ui/SMenu.vue";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { SIDEBAR_NAV_META, isNavFeatureOff } from "@/utils/sidebarNav";
import { isLoginGatedPath } from "@/router/loginGate";
import { useSettingsStore } from "@/stores/settings";
import { useStatusStore } from "@/stores/status";
import { useUserStore } from "@/stores/user";
import { useDownloadStore } from "@/stores/download";
import { useHeartMode } from "@/composables/useHeartMode";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import * as player from "@/core/player";
import IconLucideEyeOff from "~icons/lucide/eye-off";
import IconLucideSettings2 from "~icons/lucide/settings-2";
import IconSpHeartMode from "~icons/sp/heart-mode";
import SButton from "@/components/ui/SButton.vue";

const { t } = useI18n();
const router = useRouter();
const route = useRoute();
const { appearance, system: systemSettings } = useSettingsStore();
const status = useStatusStore();
const userStore = useUserStore();
const downloadStore = useDownloadStore();
const { enterHeartMode } = useHeartMode();
const { sidebarCollapsed: autoCollapsed } = useResponsiveLayout();
const settingsDialog = useSettingsDialog();

const props = withDefaults(
  defineProps<{
    /** 隐藏品牌行，用于窄屏抽屉内避免与抽屉标题重复 */
    hideLogo?: boolean;
  }>(),
  { hideLogo: false },
);

/** 抽屉内始终展开呈现，不切换为图标窄栏 */
const sidebarCollapsed = computed(() => !props.hideLogo && autoCollapsed.value);

/** 心动模式 */
const toggleHeartMode = useThrottleFn((): void => {
  if (status.heartMode) player.exitHeartMode();
  else void enterHeartMode();
}, 800);

const hiddenKeys = computed(() => new Set(appearance.sidebarHiddenKeys));

/** 「我喜欢」行尾的心动模式按钮 */
const renderHeartModeTrailing = () =>
  h(
    SButton,
    {
      type: status.heartMode ? "primary" : "default",
      variant: "tertiary",
      size: 26,
      iconSize: 16,
      round: true,
      onClick: toggleHeartMode,
    },
    { icon: () => h(IconSpHeartMode) },
  );

/** 下载任务角标 */
const renderDownloadTrailing = () =>
  h(
    "span",
    {
      class:
        "inline-flex items-center justify-center h-6 min-w-8.5 px-1.5 rounded-full bg-primary/16 text-primary text-xs font-medium tabular-nums leading-none cursor-pointer",
      onClick: () => router.push("/download"),
    },
    String(downloadStore.activeCount),
  );

/** 固定导航区：按分组生成，组间以分隔线或分组名标题区分 */
const navItems = computed<SMenuItem[]>(() => {
  const hidden = hiddenKeys.value;
  const segments: { title: string; items: SMenuItem[] }[] = [];
  for (const group of appearance.sidebarNavGroups) {
    const items: SMenuItem[] = [];
    for (const key of group.keys) {
      if (hidden.has(key)) continue;
      const entry = SIDEBAR_NAV_META[key];
      if (!entry || isNavFeatureOff(entry, systemSettings)) continue;
      // 只提供登录态内容的入口在未登录时不渲染，登录后随 isLoggedIn 直接出现
      if (!userStore.isLoggedIn && isLoginGatedPath(router, key)) continue;
      const item: SMenuItem = {
        key,
        label: t(entry.labelKey),
        icon: markRaw(entry.icon),
        // 哈希路由下链接需要带 #，否则会被当成外链地址
        to: `#${key}`,
      };
      if (key === "/liked" && userStore.isLoggedIn) item.trailing = renderHeartModeTrailing;
      if (key === "/download" && downloadStore.activeCount > 0)
        item.trailing = renderDownloadTrailing;
      items.push(item);
    }
    if (items.length === 0 && !appearance.sidebarKeepEmptyDivider) continue;
    segments.push({ title: group.showName ? group.name.trim() : "", items });
  }
  const merged: SMenuItem[] = [];
  segments.forEach((segment, index) => {
    const hasTitle = segment.title.length > 0;
    if (index > 0 && segment.items.length > 0 && (!hasTitle || appearance.sidebarNameWithDivider))
      merged.push({ key: `divider-group-${index}`, type: "divider" });
    if (hasTitle) {
      merged.push({
        key: `group-title-${index}`,
        type: "group",
        render: () =>
          h("div", { class: "flex items-center px-3 min-h-10" }, [
            h("span", { class: "text-sm text-on-surface-variant/70" }, segment.title),
          ]),
      });
    }
    merged.push(...segment.items);
  });
  return merged;
});

/** 右键目标菜单项 key，在菜单弹出前由 contextmenu 捕获阶段记录 */
const contextTargetKey = ref("");

const onMenuContextMenu = (event: MouseEvent): void => {
  const el = (event.target as HTMLElement).closest("[data-menu-key]");
  contextTargetKey.value = el?.getAttribute("data-menu-key") ?? "";
};

const contextMenuItems = computed<DropdownMenuItem[]>(() => {
  const target = contextTargetKey.value;
  const entry = SIDEBAR_NAV_META[target];
  // 歌单项（/collection/ 前缀）与可隐藏导航项均支持右键隐藏
  const hideable = entry ? !entry.pinned : target.startsWith("/collection/");
  return [
    {
      key: "hide",
      label: t("nav.menu.hideFromSidebar"),
      icon: markRaw(IconLucideEyeOff),
      show: hideable,
    },
    {
      key: "customize",
      label: t("nav.menu.customizeSidebar"),
      icon: markRaw(IconLucideSettings2),
    },
  ];
});

const onContextMenuSelect = (key: string): void => {
  if (key === "hide") {
    const target = contextTargetKey.value;
    if (target && !appearance.sidebarHiddenKeys.includes(target)) {
      appearance.sidebarHiddenKeys.push(target);
    }
    return;
  }
  if (key === "customize") settingsDialog.show("appearance", "sidebarCustomize");
};

const activeKey = computed(() => {
  // 媒体源
  if (route.path.startsWith("/collection/streaming/")) return "/streaming";
  if (route.path.startsWith("/artist/streaming/")) return "/streaming";
  // 专辑详情页归属专辑列表
  if (route.path.startsWith("/collection/local/album/")) return "/albums/local";
  // 音乐库子页面
  if (route.path.startsWith("/collection/") && !route.path.includes("/playlist/"))
    return "/library";
  // 歌手详情页归属歌手列表
  if (route.path.startsWith("/artist/local/")) return "/artists/local";
  const items = navItems.value.filter((item) => !item.type || item.type === "item");
  const matched = items.find(
    (item) => route.path === item.key || route.path.startsWith(item.key + "/"),
  )?.key;
  if (matched) return matched;
  // 歌单详情未被侧栏歌单项收编时归属歌单分区，其余页面（如搜索页）不高亮
  if (route.path.startsWith("/collection/local/playlist/")) return "/playlists/local";
  return undefined;
});

const onSelect = (key: string) => {
  router.push(key);
};

onMounted(() => {
  void downloadStore.init();
});
</script>

<template>
  <div class="flex flex-col h-full">
    <SideBarLogo v-if="!hideLogo" :collapsed="sidebarCollapsed" />
    <SContextMenu :items="contextMenuItems" @select="onContextMenuSelect">
      <div
        class="flex-1 min-h-0 pb-3 overflow-y-auto transition-[padding] duration-300"
        :class="
          sidebarCollapsed ? 'px-2 [&::-webkit-scrollbar]:hidden' : 'px-3 [scrollbar-gutter:stable]'
        "
        @contextmenu.capture="onMenuContextMenu"
      >
        <SMenu
          :items="navItems"
          :model-value="activeKey"
          :collapsed="sidebarCollapsed"
          @select="onSelect"
        />
      </div>
    </SContextMenu>
  </div>
</template>
