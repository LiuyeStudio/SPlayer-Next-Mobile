import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import DetailCover from "./DetailCover.vue";

enableAutoUnmount(afterEach);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DetailCover 大图封面", () => {
  it("解码完成前保持占位图可见，完成后才切到封面", async () => {
    let finishDecode: (() => void) | undefined;
    const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishDecode = resolve;
        }),
    );
    const wrapper = mount(DetailCover, {
      props: { src: "https://cdn.test/large.jpg", alt: "大图" },
    });
    const cover = wrapper.get("[data-cover-image]");
    Object.defineProperty(cover.element, "complete", { configurable: true, value: true });
    Object.defineProperty(cover.element, "naturalWidth", { configurable: true, value: 1000 });

    await cover.trigger("load");
    await flushPromises();

    expect(decode).toHaveBeenCalledOnce();
    expect((cover.element as HTMLElement).style.opacity).toBe("0");
    expect(wrapper.findAll("img")).toHaveLength(2);

    finishDecode?.();
    await flushPromises();

    expect((cover.element as HTMLElement).style.opacity).toBe("1");
    expect(wrapper.findAll("img")).toHaveLength(1);
  });
});
