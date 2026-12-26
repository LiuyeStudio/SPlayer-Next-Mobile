<script setup lang="ts">
defineOptions({ name: "CollectionScopeSwitch" });

import type { CollectionScope, CollectionSection } from "@/composables/useCollectionScope";
import { useCollectionScope } from "@/composables/useCollectionScope";
import IconLucideHardDrive from "~icons/lucide/hard-drive";
import IconLucideCloud from "~icons/lucide/cloud";

const props = defineProps<{
  /** 分区类型 */
  section: CollectionSection;
}>();

const { t } = useI18n();
const { scope, setScope } = useCollectionScope(toRef(props, "section"));

/** 切换选项，形态对齐「我喜欢的音乐」页头的本地/在线胶囊切换 */
const options = computed(() => [
  {
    key: "local" as const satisfies CollectionScope,
    label: t("collection.scope.local"),
    icon: markRaw(IconLucideHardDrive),
  },
  {
    key: "cloud" as const satisfies CollectionScope,
    label: t("collection.scope.cloud"),
    icon: markRaw(IconLucideCloud),
  },
]);
</script>

<template>
  <div
    role="group"
    :aria-label="`${t('collection.scope.local')} / ${t('collection.scope.cloud')}`"
    class="flex shrink-0 items-center rounded-full bg-on-surface/3 p-0.5"
  >
    <SButton
      v-for="item in options"
      :key="item.key"
      :type="scope === item.key ? 'primary' : 'default'"
      :variant="scope === item.key ? 'tertiary' : 'ghost'"
      circle
      :size="36"
      :title="item.label"
      :aria-label="item.label"
      :aria-pressed="scope === item.key"
      :class="scope === item.key ? undefined : 'text-on-surface-variant/70'"
      @click="setScope(item.key)"
    >
      <template #icon>
        <component :is="item.icon" />
      </template>
    </SButton>
  </div>
</template>
