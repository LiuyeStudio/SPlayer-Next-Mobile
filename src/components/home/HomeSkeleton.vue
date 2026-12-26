<script setup lang="ts">
withDefaults(defineProps<{ kind: "rail" | "hero" }>(), { kind: "rail" });
</script>

<template>
  <div v-if="kind === 'hero'" class="flex items-stretch gap-4 p-5 lt-compact:gap-3 lt-compact:p-4">
    <div
      class="size-28 shrink-0 self-center animate-pulse rounded-xl bg-surface-alt lt-compact:size-24"
    />
    <div class="flex min-w-0 flex-1 flex-col gap-3">
      <div class="h-6 w-20 animate-pulse rounded-full bg-surface-alt" />
      <div class="h-6 w-3/4 animate-pulse rounded bg-surface-alt" />
      <div class="h-4 w-1/2 animate-pulse rounded bg-surface-alt" />
      <div class="mt-1 flex items-center gap-2">
        <div class="size-9 animate-pulse rounded-full bg-surface-alt" />
        <div class="size-9 animate-pulse rounded-full bg-surface-alt" />
      </div>
    </div>
  </div>
  <div v-else class="flex gap-3 overflow-hidden">
    <div v-for="i in 4" :key="i" class="w-[38vw] shrink-0 lg:w-44">
      <div class="aspect-square animate-pulse rounded-xl bg-surface-alt" />
      <div class="mt-2 h-3.5 w-3/4 animate-pulse rounded bg-surface-alt" />
    </div>
  </div>
</template>
