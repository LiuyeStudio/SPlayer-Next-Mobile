import { mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { afterEach, describe, expect, it, vi } from "vitest";
import SDialog from "./SDialog.vue";

const { compactRef } = vi.hoisted(() => ({ compactRef: { value: false } }));

vi.mock("@/composables/useResponsiveLayout", () => ({
  useResponsiveLayout: () => ({ isCompact: compactRef, isNarrow: { value: false } }),
}));

/** 切换模拟视口：紧凑走底部抽屉，宽屏保持卡片 */
const stubViewport = (compact: boolean): void => {
  compactRef.value = compact;
};

/** 渲染抽屉式对话框并返回挂载结果 */
const mountSheetDialog = () =>
  mount(SDialog, {
    props: { open: true, title: "标题", sheet: true, cover: true },
    global: { plugins: [createPinia()] },
    attachTo: document.body,
  });

/**
 * 创建带触点纵坐标的触摸事件（jsdom 无原生 Touch 构造器）
 * @param type - 事件名
 * @param clientY - 触点纵坐标
 * @returns 触摸事件
 */
const touchEvent = (type: string, clientY: number): Event => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touches = type === "touchend" || type === "touchcancel" ? [] : [{ clientY }];
  Object.defineProperty(event, "touches", { value: touches });
  return event;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("SDialog 底部抽屉模式", () => {
  it("紧凑视口渲染底部抽屉与把手，宽屏保持卡片样式", async () => {
    stubViewport(true);
    const compactWrapper = mountSheetDialog();
    await Promise.resolve();
    const sheet = document.querySelector("[data-dialog-sheet]");
    expect(sheet).toBeTruthy();
    expect(sheet?.querySelector("[data-dialog-handle]")).toBeTruthy();
    // 抽屉模式不渲染默认「关闭」按钮，收起依赖把手下拉与遮罩点击
    expect(document.querySelector("[data-dialog-footer]")).toBeNull();
    compactWrapper.unmount();

    stubViewport(false);
    const wideWrapper = mountSheetDialog();
    await Promise.resolve();
    expect(document.querySelector("[data-dialog-sheet]")).toBeNull();
    expect(document.querySelector("[data-dialog-handle]")).toBeNull();
    // 宽屏卡片保留默认「关闭」按钮
    const footer = document.querySelector("[data-dialog-footer]");
    expect(footer?.textContent).toContain("关闭");
    wideWrapper.unmount();
  });

  it("抽屉内下拉超过阈值后触发关闭", async () => {
    stubViewport(true);
    const wrapper = mountSheetDialog();
    await Promise.resolve();
    const sheet = document.querySelector("[data-dialog-content]") as HTMLElement;

    sheet.dispatchEvent(touchEvent("touchstart", 300));
    sheet.dispatchEvent(touchEvent("touchmove", 330));
    sheet.dispatchEvent(touchEvent("touchmove", 390));
    sheet.dispatchEvent(touchEvent("touchend", 390));

    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
    wrapper.unmount();
  });

  it("小幅下拉但快速滑动时按速度阈值触发关闭", async () => {
    stubViewport(true);
    const wrapper = mountSheetDialog();
    await Promise.resolve();
    const sheet = document.querySelector("[data-dialog-content]") as HTMLElement;

    sheet.dispatchEvent(touchEvent("touchstart", 300));
    sheet.dispatchEvent(touchEvent("touchmove", 320));
    sheet.dispatchEvent(touchEvent("touchend", 320));

    // 小位移但瞬时完成，速度远超阈值，同样按轻扫关闭处理
    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
    wrapper.unmount();
  });

  it("遮罩区域下拉同样驱动抽屉收起，轻点仍走点击关闭", async () => {
    stubViewport(true);
    const wrapper = mountSheetDialog();
    await Promise.resolve();
    const overlay = document.querySelector("[data-dialog-overlay]") as HTMLElement;

    // 轻点无位移：手势不接管，交给原有点击关闭
    overlay.dispatchEvent(touchEvent("touchstart", 300));
    overlay.dispatchEvent(touchEvent("touchend", 300));
    expect(wrapper.emitted("update:open")).toBeUndefined();

    // 遮罩下拉超过阈值：走抽屉收起
    overlay.dispatchEvent(touchEvent("touchstart", 300));
    overlay.dispatchEvent(touchEvent("touchmove", 330));
    overlay.dispatchEvent(touchEvent("touchmove", 390));
    overlay.dispatchEvent(touchEvent("touchend", 390));
    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
    wrapper.unmount();
  });
});
