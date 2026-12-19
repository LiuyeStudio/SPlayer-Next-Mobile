import type { PersonalFmOptions } from "@shared/types/platform/netease";
import { useStatusStore } from "@/stores/status";
import { useOnlineFeatures } from "@/composables/useOnlineFeatures";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";
import { resolvePersonalFmProvider } from "@/platform/android/online/recommend/personalFm";

/**
 * 私人 FM
 *
 * 调用 NCM /personal_fm / /personal/fm/mode 拉一批推荐，进入 FM 模式播放
 */
export const useFmMode = () => {
  const { t } = useI18n();
  const status = useStatusStore();
  const { availability, suppressUpsellCards } = useOnlineFeatures();

  /**
   * 进入私人 FM
   * @param options - 可选的 FM 模式与场景选项
   */
  const enterFmMode = async (options?: PersonalFmOptions): Promise<void> => {
    if (status.fmMode && !options) {
      toast.info(t("player.fm.already"));
      return;
    }
    const current = availability.value.personalFm;
    const provider = resolvePersonalFmProvider(current.providerPlatform);
    if (current.state !== "available" || !provider) {
      // 未接入的平台静默降级；仅对已确认的网易云 FM 在需要登录且未抑制引导时给出反馈
      if (current.state === "loginRequired" && provider && !suppressUpsellCards.value) {
        toast.warning(t("player.fm.needLogin"));
      }
      return;
    }
    const loading = toast.loading(t("player.fm.loading"), { duration: 0 });
    try {
      const ok = await player.playPersonalFm(options);
      if (ok) toast.success(t("player.fm.entered"));
      else toast.warning(t("player.fm.failed"));
    } catch (error) {
      console.error("[fm] 进入失败:", error);
      toast.warning(t("player.fm.failed"));
    } finally {
      loading.close();
    }
  };

  return { enterFmMode };
};
