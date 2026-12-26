import { mount } from "@vue/test-utils";
import { defineComponent } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import SContextMenu from "./SContextMenu.vue";

const { compactRef } = vi.hoisted(() => ({ compactRef: { value: true } }));

vi.mock("@/composables/useResponsiveLayout", () => ({
  useResponsiveLayout: () => ({ isCompact: compactRef, isNarrow: { value: false } }),
}));

/** 长按菜单的 reka 根组件桩：渲染插槽并透出 update:open */
const RootStub = defineComponent({
  name: "ContextMenuRoot",
  emits: ["update:open"],
  template: "<div><slot /></div>",
});

const PortalStub = defineComponent({
  name: "ContextMenuPortal",
  template: "<div><slot /></div>",
});

const TriggerStub = defineComponent({
  name: "ContextMenuTrigger",
  template: "<div><slot /></div>",
});

const ImgStub = defineComponent({
  name: "SImg",
  props: { src: String },
  template: '<img :src="src" />',
});

const items = [
  { key: "play", label: "播放" },
  {
    key: "download",
    label: "下载",
    children: [
      { key: "download-lq", label: "标准音质" },
      { key: "download-lossless", label: "无损音质" },
    ],
  },
];

const header = { cover: "cover://demo.jpg", title: "测试歌曲", subtitle: "测试歌手" };

/** 挂载抽屉模式菜单并打开 */
const mountOpenSheet = async () => {
  const wrapper = mount(SContextMenu, {
    props: { items, sheet: true, sheetHeader: header, pressOpenDelay: 500 },
    global: {
      components: {
        ContextMenuRoot: RootStub,
        ContextMenuPortal: PortalStub,
        ContextMenuTrigger: TriggerStub,
        SImg: ImgStub,
      },
    },
    attachTo: document.body,
  });
  wrapper.findComponent(RootStub).vm.$emit("update:open", true);
  await Promise.resolve();
  return wrapper;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("SContextMenu 底部抽屉子页", () => {
  it("打开后根视图平铺展示菜单项，带子项的入口带箭头", async () => {
    const wrapper = await mountOpenSheet();
    const sheet = document.querySelector("[data-context-sheet]")!;
    const keys = [...sheet.querySelectorAll("[data-context-item]")].map((el) =>
      el.getAttribute("data-context-item"),
    );
    expect(keys).toEqual(["play", "download"]);
    // 根视图顶部展示歌曲头图行
    expect(sheet.querySelector("img")?.getAttribute("src")).toBe("cover://demo.jpg");
    expect(sheet.textContent).toContain("测试歌曲");
    expect(sheet.textContent).toContain("测试歌手");
    expect(sheet.querySelector("[aria-label='返回']")).toBeNull();
    wrapper.unmount();
  });

  it("点击带子项的入口跳转子页并渲染歌曲头图行", async () => {
    const wrapper = await mountOpenSheet();
    const item = document.querySelectorAll("[data-context-item]")[1] as HTMLButtonElement;
    item.click();
    await Promise.resolve();
    const sheet = document.querySelector("[data-context-sheet]")!;
    expect(sheet.querySelector("[data-context-sub-back]")).toBeTruthy();
    const img = sheet.querySelector("img");
    expect(img?.getAttribute("src")).toBe("cover://demo.jpg");
    expect(sheet.textContent).toContain("测试歌曲");
    expect(sheet.textContent).toContain("测试歌手");
    expect(sheet.textContent).toContain("无损音质");
    wrapper.unmount();
  });

  it("子页点击返回回到根视图，选中子项后关闭并派发 select", async () => {
    const wrapper = await mountOpenSheet();
    (document.querySelectorAll("[data-context-item]")[1] as HTMLButtonElement).click();
    await Promise.resolve();
    (document.querySelector("[data-context-sub-back]") as HTMLButtonElement).click();
    await Promise.resolve();
    const sheet = document.querySelector("[data-context-sheet]")!;
    expect(sheet.textContent).toContain("播放");

    (document.querySelectorAll("[data-context-item]")[1] as HTMLButtonElement).click();
    await Promise.resolve();
    (document.querySelectorAll("[data-context-item]")[1] as HTMLButtonElement).click();
    await Promise.resolve();
    expect(wrapper.emitted("select")?.at(-1)).toEqual(["download-lossless"]);
    expect(document.querySelector("[data-context-sheet]")).toBeNull();
    wrapper.unmount();
  });
});
