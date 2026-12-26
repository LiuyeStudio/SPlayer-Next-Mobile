<script setup lang="ts">
import { useUpdateStore } from "@/stores/update";
import { platform } from "@/platform/capabilities";
import { formatFileSize } from "@/utils/format";
import IconLucideDownload from "~icons/lucide/download";
import IconLucideLoaderCircle from "~icons/lucide/loader-circle";

const { t } = useI18n();
const update = useUpdateStore();

/** Android 端把更新下载并入下载管理，桌面端仍走更新弹窗 */
const visible = computed(
  () =>
    platform === "android" &&
    update.hasUpdate &&
    (update.phase === "available" || update.downloadIconVisible),
);

const isBusy = computed(() => update.phase === "downloading" || update.phase === "installing");

const percent = computed(() =>
  update.total > 0
    ? Math.min(100, Math.round((update.bytes / update.total) * 100))
    : update.percent,
);

/** 卡片副标题，按阶段给出进度、待安装或失败原因 */
const statusText = computed(() => {
  if (update.phase === "downloading") {
    const bytes = t("update.bytesProgress", {
      done: formatFileSize(update.bytes),
      total: formatFileSize(update.total),
    });
    return `${bytes} · ${percent.value}%`;
  }
  if (update.phase === "downloaded") return t("update.installHint");
  if (update.phase === "installing") return t("update.installing");
  if (update.errorSource === "download") return t("update.failed");
  return update.meta && update.meta.size > 0 ? formatFileSize(update.meta.size) : "";
});

/** 主操作文案，下载中与安装中没有可点操作 */
const actionLabel = computed(() => {
  if (update.phase === "available") return t("update.download");
  if (update.phase === "downloaded") return t("update.install");
  if (update.phase === "error" && update.errorSource === "download")
    return t("update.retryDownload");
  return "";
});

/** 条目点击即主操作：开始下载、失败重试或就地安装 */
const onActivate = (): void => {
  if (!actionLabel.value) return;
  if (update.phase === "downloaded") update.install();
  else update.startDownload();
};
</script>

<template>
  <div v-if="visible" class="px-3 pb-3 lt-compact:px-1">
    <div
      class="flex items-center gap-3 pl-3 pr-6 h-19 rounded-xl border-2 border-solid bg-surface-panel border-primary/12 transition-[background-color,border-color] duration-200 hover:border-primary/30 cursor-pointer lt-compact:gap-2 lt-compact:pl-2 lt-compact:pr-2"
      @click="onActivate"
    >
      <div
        class="w-8 shrink-0 flex items-center justify-center text-on-surface-variant lt-compact:w-6"
      >
        <IconLucideLoaderCircle v-if="isBusy" class="size-4 animate-spin" />
        <IconLucideDownload v-else class="size-4" />
      </div>
      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-base font-medium leading-tight truncate lt-compact:text-sm">
            {{ t("download.appUpdate") }}
          </span>
          <STag v-if="update.meta" type="primary" variant="outline" size="tiny" class="shrink-0">
            v{{ update.meta.version }}
          </STag>
        </div>
        <div
          class="text-sm mt-1 truncate text-on-surface-variant tabular-nums lt-compact:text-xs"
          :class="update.errorSource === 'download' ? 'text-red-500/85' : ''"
        >
          {{ statusText }}
        </div>
      </div>
      <div v-if="update.phase === 'downloading'" class="w-32 shrink-0 lt-compact:w-14">
        <div class="h-1.5 w-full rounded-full bg-on-surface/10 overflow-hidden lt-compact:h-2.5">
          <div
            class="h-full rounded-full bg-primary transition-[width] duration-200"
            :style="{ width: `${percent}%` }"
          />
        </div>
        <span class="text-xs text-on-surface-variant/60 tabular-nums text-left">
          {{ percent }}%
        </span>
      </div>
      <div class="w-20 shrink-0 flex items-center justify-center gap-1 lt-compact:w-18" @click.stop>
        <SButton
          v-if="actionLabel"
          type="primary"
          variant="secondary"
          size="small"
          @click="onActivate"
        >
          {{ actionLabel }}
        </SButton>
      </div>
    </div>
  </div>
</template>
