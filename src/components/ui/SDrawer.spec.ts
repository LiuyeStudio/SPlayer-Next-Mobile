import { mount } from "@vue/test-utils";
import { defineComponent } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SDrawer from "./SDrawer.vue";

/** 模拟 PointerEvent：jsdom 未内建，用 MouseEvent 扩展补齐手势所需的只读字段 */
class PointerEventPolyfill extends MouseEvent {
  pointerId: number;
  pointerType: string;
  isPrimary: boolean;
  constructor(
    type: string,
    init: MouseEventInit & { pointerId?: number; pointerType?: string; isPrimary?: boolean },
  ) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? "touch";
    this.isPrimary = init.isPrimary ?? true;
  }
}

const RootStub = defineComponent({ name: "DialogRoot", template: "<div><slot /></div>" });
const PortalStub = defineComponent({ name: "DialogPortal", template: "<div><slot /></div>" });
const TriggerStub = defineComponent({ name: "DialogTrigger", template: "<div><slot /></div>" });
const OverlayStub = defineComponent({ name: "DialogOverlay", template: "<div><slot /></div>" });
const ContentStub = defineComponent({ name: "DialogContent", template: "<div><slot /></div>" });
const TitleStub = defineComponent({ name: "DialogTitle", template: "<div><slot /></div>" });
const DescriptionStub = defineComponent({
  name: "DialogDescription",
  template: "<div><slot /></div>",
});
const CloseStub = defineComponent({ name: "DialogClose", template: "<div><slot /></div>" });

/** 面板与遮罩的模拟宽度，配合 offsetWidth 桩驱动百分比换算与阈值判定 */
const PANEL_WIDTH = 288;

const mountDrawer = (side: "left" | "right") =>
  mount(SDrawer, {
    props: {
      open: true,
      side,
      width: `${PANEL_WIDTH}px`,
      closable: false,
      modal: true,
      title: "测试",
    },
    global: {
      components: {
        DialogRoot: RootStub,
        DialogPortal: PortalStub,
        DialogTrigger: TriggerStub,
        DialogOverlay: OverlayStub,
        DialogContent: ContentStub,
        DialogTitle: TitleStub,
        DialogDescription: DescriptionStub,
        DialogClose: CloseStub,
      },
    },
    attachTo: document.body,
  });

/** 在元素上派发一段模拟触摸手势 */
const fire = (
  el: EventTarget,
  type: string,
  clientX: number,
  clientY = 100,
): PointerEventPolyfill => {
  const event = new PointerEventPolyfill(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX,
    clientY,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
  });
  el.dispatchEvent(event);
  return event;
};

const getPanel = (wrapper: ReturnType<typeof mountDrawer>): HTMLElement =>
  wrapper.findComponent(ContentStub).element as HTMLElement;

const getOverlay = (wrapper: ReturnType<typeof mountDrawer>): HTMLElement =>
  wrapper.findComponent(OverlayStub).element as HTMLElement;

beforeEach(() => {
  // jsdom 不支持 translate 属性判定与指针捕获，统一打桩；关闭动效走同步收尾路径
  vi.spyOn(CSS, "supports").mockImplementation((...args: unknown[]) =>
    args[0] === "translate" ? true : false,
  );
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  document.documentElement.setAttribute("data-reduced-motion", "");
});

afterEach(() => {
  document.documentElement.removeAttribute("data-reduced-motion");
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("SDrawer 侧滑手势", () => {
  it("左抽屉拖动越过阈值后关闭并滑出面板", () => {
    const wrapper = mountDrawer("left");
    const panel = getPanel(wrapper);
    Object.defineProperty(panel, "offsetWidth", { value: PANEL_WIDTH });

    fire(panel, "pointerdown", 200);
    fire(panel, "pointermove", 190);
    fire(panel, "pointermove", 60);
    fire(panel, "pointerup", 60);

    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
    expect(panel.style.translate).toBe("-100%");
    expect(getOverlay(wrapper).style.opacity).toBe("0");
    wrapper.unmount();
  });

  it("左抽屉快速甩动即使位移不足也能关闭", () => {
    const wrapper = mountDrawer("left");
    const panel = getPanel(wrapper);
    Object.defineProperty(panel, "offsetWidth", { value: PANEL_WIDTH });

    fire(panel, "pointerdown", 200);
    fire(panel, "pointermove", 190);
    fire(panel, "pointermove", 170);
    fire(panel, "pointerup", 164);

    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
    expect(panel.style.translate).toBe("-100%");
    wrapper.unmount();
  });

  it("左抽屉位移不足且速度不足时回弹保持打开", () => {
    const wrapper = mountDrawer("left");
    const panel = getPanel(wrapper);
    Object.defineProperty(panel, "offsetWidth", { value: PANEL_WIDTH });

    fire(panel, "pointerdown", 200);
    fire(panel, "pointermove", 190);
    fire(panel, "pointermove", 185);
    fire(panel, "pointerup", 185);

    expect(wrapper.emitted("update:open")).toBeUndefined();
    expect(panel.style.translate).toBe("");
    expect(panel.style.willChange).toBe("");
    wrapper.unmount();
  });

  it("从遮罩起手的拖动同样驱动面板并关闭", () => {
    const wrapper = mountDrawer("left");
    const panel = getPanel(wrapper);
    const overlay = getOverlay(wrapper);
    Object.defineProperty(panel, "offsetWidth", { value: PANEL_WIDTH });

    fire(overlay, "pointerdown", 400);
    fire(overlay, "pointermove", 390);
    fire(overlay, "pointermove", 260);
    fire(overlay, "pointerup", 260);

    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
    expect(panel.style.translate).toBe("-100%");
    wrapper.unmount();
  });

  it("右抽屉向右拖动关闭，向左拖动回弹不误关", () => {
    const wrapper = mountDrawer("right");
    const panel = getPanel(wrapper);
    Object.defineProperty(panel, "offsetWidth", { value: PANEL_WIDTH });

    // 向左拖（反向）应被钳制并回弹
    fire(panel, "pointerdown", 100);
    fire(panel, "pointermove", 90);
    fire(panel, "pointermove", -50);
    fire(panel, "pointerup", -50);
    expect(wrapper.emitted("update:open")).toBeUndefined();
    expect(panel.style.translate).toBe("");

    // 向右拖越过阈值应关闭
    fire(panel, "pointerdown", 100);
    fire(panel, "pointermove", 110);
    fire(panel, "pointermove", 240);
    fire(panel, "pointerup", 240);
    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
    expect(panel.style.translate).toBe("100%");
    wrapper.unmount();
  });
});
