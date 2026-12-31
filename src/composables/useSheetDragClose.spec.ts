import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useSheetDragClose } from "./useSheetDragClose";

vi.mock("@/composables/useDragSort", () => ({ isAnyDragSortActive: vi.fn(() => false) }));

/**
 * 构造一段可复用的触摸事件
 * @param clientY - 当前手指纵向位置
 * @param target - 触摸目标元素
 * @returns 单指触摸事件对象
 */
const touchEvent = (clientY: number, target: HTMLElement = document.body): TouchEvent =>
  ({
    touches: [{ clientY }],
    target,
    cancelable: false,
    preventDefault: () => {},
  }) as unknown as TouchEvent;

describe("useSheetDragClose 同步位移", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 让手势耗时可控，避免同步连续调用导致速度阈值误判
    vi.spyOn(performance, "now").mockReturnValue(0);
  });

  it("拖动时把偏移与拖动状态镜像到 sync，未达标回弹归零", () => {
    const sync = { offset: ref(0), dragging: ref(false), closing: ref(false) };
    const onClose = vi.fn();
    const drag = useSheetDragClose({ onClose, sync });

    drag.onTouchStart(touchEvent(0));
    let now = 100;
    vi.mocked(performance.now).mockImplementation(() => (now += 100));
    drag.onTouchMove(touchEvent(60));
    expect(sync.offset.value).toBe(60);
    expect(sync.dragging.value).toBe(true);

    // 位移与速度都不足阈值，回弹归零
    drag.onTouchEnd();
    expect(sync.offset.value).toBe(0);
    expect(sync.dragging.value).toBe(false);
    expect(sync.closing.value).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("达到收起阈值时先置 closing 再回调 onClose，且保留当前位移", () => {
    const sync = { offset: ref(0), dragging: ref(false), closing: ref(false) };
    const onClose = vi.fn();
    const drag = useSheetDragClose({ onClose, sync });

    drag.onTouchStart(touchEvent(0));
    drag.onTouchMove(touchEvent(120));
    drag.onTouchEnd();

    expect(sync.closing.value).toBe(true);
    expect(sync.offset.value).toBe(120);
    expect(sync.dragging.value).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("未传 sync 时其余使用方行为不变", () => {
    const onClose = vi.fn();
    const drag = useSheetDragClose({ onClose });

    drag.onTouchStart(touchEvent(0));
    drag.onTouchMove(touchEvent(120));
    expect(drag.sheetStyle.value?.transform).toContain("translateY(120px)");
    drag.onTouchEnd();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(drag.sheetStyle.value?.["--sheet-offset"]).toBe("120px");
    expect(drag.sheetStyle.value?.transform).toContain("translateY(120px)");
  });
});
