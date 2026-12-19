<script setup lang="ts">
import type { Platform } from "@shared/types/platform";
import PlatformAccount from "./PlatformAccount.vue";

defineOptions({ inheritAttrs: false });

/** Android 固定展示网易云账号，在线功能平台偏好不改变登录账号 */
const accountPlatform: Platform = "netease";
</script>

<template>
  <PlatformAccount :key="accountPlatform" v-bind="$attrs" :platform="accountPlatform" />
</template>
