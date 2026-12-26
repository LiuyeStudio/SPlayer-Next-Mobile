import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import IconLucideHeart from "~icons/lucide/heart";
import IconLucideRadio from "~icons/lucide/radio";
import QuickActionRow from "./QuickActionRow.vue";
import type { QuickActionItem } from "./QuickActionRow.vue";

/** 模拟入口 */
const ACTIONS: QuickActionItem[] = [
  { icon: IconLucideHeart, title: "心动模式", run: () => undefined },
  { icon: IconLucideRadio, title: "私人 FM", run: () => undefined },
];

describe("QuickActionRow 金刚区", () => {
  it("逐项渲染圆形图标与短文案", () => {
    const wrapper = mount(QuickActionRow, { props: { actions: ACTIONS } });
    const buttons = wrapper.findAll("button");
    expect(buttons).toHaveLength(2);
    expect(wrapper.text()).toContain("心动模式");
    expect(wrapper.text()).toContain("私人 FM");
    expect(buttons[0].attributes("aria-label")).toBe("心动模式");
  });

  it("点击入口执行对应行为", async () => {
    const runHeart = vi.fn();
    const runFm = vi.fn();
    const wrapper = mount(QuickActionRow, {
      props: {
        actions: [
          { icon: IconLucideHeart, title: "心动模式", run: runHeart },
          { icon: IconLucideRadio, title: "私人 FM", run: runFm },
        ],
      },
    });
    await wrapper.findAll("button")[1].trigger("click");
    expect(runFm).toHaveBeenCalledTimes(1);
    expect(runHeart).not.toHaveBeenCalled();
  });
});
