<script setup lang="ts">
import { usePreferredPlatform } from "@/composables/usePreferredPlatform";
import PlatformAccount from "./PlatformAccount.vue";

defineOptions({ inheritAttrs: false });

/** Android 仅展示当前偏好的平台账号，平台切换时重新挂载以刷新资料 */
const preferredPlatform = usePreferredPlatform();
</script>

<template>
  <PlatformAccount :key="preferredPlatform" v-bind="$attrs" :platform="preferredPlatform" />
</template>
