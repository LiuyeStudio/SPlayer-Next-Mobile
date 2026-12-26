/** 交错上浮的间隔（毫秒） */
const REVEAL_STEP_MS = 80;

/**
 * 首页各区块进入视口时的交错上浮动效

 * 观察容器内标记 data-reveal 的元素，首次进入视口后按同批元素 80ms 交错
 * 加入 reveal-in，一次性触发后移除监听；prefers-reduced-motion 或环境
 * 不支持 IntersectionObserver 时直接呈现，不做动画
 * @param root - 承载各区块的容器 ref
 */
export const useRevealStagger = (root: Ref<HTMLElement | null>): void => {
  onMounted(() => {
    const container = root.value;
    if (!container) return;
    const targets = Array.from(container.querySelectorAll<HTMLElement>("[data-reveal]"));
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (reducedMotion || typeof IntersectionObserver === "undefined") {
      for (const target of targets) target.classList.add("reveal-in");
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries
          .filter((entry) => entry.isIntersecting)
          .forEach((entry, index) => {
            const target = entry.target as HTMLElement;
            target.style.transitionDelay = `${index * REVEAL_STEP_MS}ms`;
            target.classList.add("reveal-in");
            observer.unobserve(target);
          });
      },
      { threshold: 0.15 },
    );
    for (const target of targets) observer.observe(target);
    onBeforeUnmount(() => observer.disconnect());
  });
};
