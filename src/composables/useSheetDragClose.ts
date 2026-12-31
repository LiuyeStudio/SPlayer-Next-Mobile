import { isAnyDragSortActive } from "@/composables/useDragSort";
import type { Ref } from "vue";

/** 触发收起的最小下位移 */
const DEFAULT_CLOSE_DISTANCE = 80;
/** 触发收起的最小下滑速度 */
const DEFAULT_CLOSE_VELOCITY = 0.5;
/** 认定为下拉手势所需的最小位移，与长按排序的抖动阈值一致以避开长按冲突 */
const ENGAGE_DISTANCE = 5;

interface SheetDragCloseOptions {
  /** 位移或速度达标时执行的关闭回调 */
  onClose: () => void;
  /** 触发收起的最小位移 */
  closeDistance?: number;
  /** 触发收起的最小下滑速度 */
  closeVelocity?: number;
  /** 位移镜像目标，传入时手势状态同步给壳层，位移由壳层统一驱动 */
  sync?: SheetDragSync;
}

/** 手势位移同步到壳层的共享状态，用于把下拉位移提升到面板层驱动整体移动 */
export interface SheetDragSync {
  /** 当前下拉偏移量（px） */
  offset: Ref<number>;
  /** 手指是否正在拖动 */
  dragging: Ref<boolean>;
  /** 手势是否已判定收起，面板进入滑出过渡 */
  closing: Ref<boolean>;
}

/**
 * 底部抽屉下拉收起手势
 * 整个抽屉区域均可发起下拉，触摸目标在滚动列表内时仅在列表已到顶部且下拉方向向下时接管
 * 其余情况放行给列表滚动，并避让长按拖拽排序
 * @param options - 关闭回调与阈值配置
 * @returns 手势状态与模板触摸事件处理函数
 */
export const useSheetDragClose = (options: SheetDragCloseOptions) => {
  const {
    onClose,
    closeDistance = DEFAULT_CLOSE_DISTANCE,
    closeVelocity = DEFAULT_CLOSE_VELOCITY,
    sync,
  } = options;

  const sheetOffset = ref(0);
  const sheetDragging = ref(false);
  /** 收起时已释放内联位移，交由离开过渡用 --sheet-offset 变量接管起点 */
  const released = ref(false);
  /**
   * 把当前手势状态同步给壳层
   * 壳层用共享位移驱动面板整体移动，必须在状态变化的同一同步段内提交，避免过渡起点错帧
   */
  const commitSync = (): void => {
    if (!sync) return;
    sync.offset.value = sheetOffset.value;
    sync.dragging.value = sheetDragging.value;
  };
  let startY = 0;
  let lastY = 0;
  let startAt = 0;
  /** 触摸起点所在的滚动容器，用于滚动冲突判断 */
  let scrollEl: HTMLElement | null = null;
  /** 手势已被抽屉接管，开始跟随手指 */
  let engaged = false;
  /** 手势已让位给滚动或排序，本轮不再接管 */
  let aborted = false;

  /** 抽屉下移量与过渡：拖动中不设过渡，松手后回弹；位移同时暴露为 CSS 变量供收起过渡取起点 */
  const sheetStyle = computed(() => {
    if (sheetOffset.value <= 0) return undefined;
    const style: Record<string, string> = {
      "--sheet-offset": `${sheetOffset.value}px`,
    };
    if (released.value) return style;
    return {
      ...style,
      transform: `translateY(${sheetOffset.value}px)`,
      transition: sheetDragging.value ? "none" : "transform 220ms ease-out",
    };
  });

  /**
   * 释放内联位移，仅保留 --sheet-offset 变量
   * 供带离开过渡的抽屉在 onClose 前调用，让过渡从当前手指位置平滑继续
   */
  const release = (): void => {
    released.value = true;
  };

  /**
   * 清空手势残留位移
   * 供离开过渡不消费 --sheet-offset 的容器在重新打开前复位，避免旧位移压住新内容
   */
  const reset = (): void => {
    sheetOffset.value = 0;
    sheetDragging.value = false;
    released.value = false;
    if (sync) sync.closing.value = false;
    commitSync();
  };

  /**
   * 从触摸目标向上查找第一个纵向滚动容器
   * @param target - 触摸目标元素
   * @returns 滚动容器，未找到时为 null
   */
  const findScrollContainer = (target: EventTarget | null): HTMLElement | null => {
    let node = target instanceof HTMLElement ? target : null;
    while (node) {
      if (node.scrollHeight > node.clientHeight + 1) {
        const overflowY = getComputedStyle(node).overflowY;
        if (overflowY === "auto" || overflowY === "scroll") return node;
      }
      node = node.parentElement;
    }
    return null;
  };

  /**
   * 记录下拉手势起点并探测触摸目标所在的滚动容器
   * @param event - 触摸事件
   */
  const onTouchStart = (event: TouchEvent): void => {
    const touch = event.touches[0];
    if (!touch || event.touches.length > 1) return;
    if (sync) sync.closing.value = false;
    sheetOffset.value = 0;
    sheetDragging.value = false;
    released.value = false;
    commitSync();
    engaged = false;
    aborted = false;
    startY = touch.clientY;
    lastY = startY;
    startAt = performance.now();
    scrollEl = findScrollContainer(event.target);
  };

  /**
   * 跟随手指下移抽屉，滚动冲突与列表拖拽排序时让位
   * @param event - 触摸事件
   */
  const onTouchMove = (event: TouchEvent): void => {
    const touch = event.touches[0];
    if (!touch || aborted) return;
    // 长按拖拽排序进行中，抽屉手势立即让位并回弹
    if (isAnyDragSortActive()) {
      aborted = true;
      if (engaged) {
        engaged = false;
        sheetDragging.value = false;
        sheetOffset.value = 0;
        commitSync();
      }
      return;
    }
    const delta = touch.clientY - startY;
    if (!engaged) {
      // 列表未滚到顶部时下拉属于滚动惯性，交给列表自身处理
      if (scrollEl && scrollEl.scrollTop > 0) {
        aborted = true;
        return;
      }
      if (delta > ENGAGE_DISTANCE) {
        engaged = true;
        sheetDragging.value = true;
      } else {
        return;
      }
    }
    if (event.cancelable) event.preventDefault();
    lastY = touch.clientY;
    sheetOffset.value = Math.max(0, lastY - startY);
    commitSync();
  };

  /** 手势结束：位移或速度达标时关闭抽屉，否则回弹 */
  const onTouchEnd = (): void => {
    if (!engaged) return;
    engaged = false;
    const elapsed = Math.max(1, performance.now() - startAt);
    const velocity = (lastY - startY) / elapsed;
    const shouldClose = sheetOffset.value > closeDistance || velocity > closeVelocity;
    if (shouldClose) {
      if (sync) sync.closing.value = true;
      // 收起时保留当前位移直到收起过渡接管，避免页面先弹回 0 再收起
      sheetDragging.value = false;
      onClose();
      commitSync();
      return;
    }
    sheetDragging.value = false;
    sheetOffset.value = 0;
    commitSync();
  };

  /** 手势被系统取消时直接回弹 */
  const onTouchCancel = (): void => {
    engaged = false;
    sheetDragging.value = false;
    sheetOffset.value = 0;
    released.value = false;
    commitSync();
  };

  return { sheetStyle, release, reset, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel };
};
