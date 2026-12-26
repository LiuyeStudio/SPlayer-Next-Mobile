import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import zhCN from "@/i18n/locales/zh-CN.json";
import SectionHeader from "./SectionHeader.vue";

/** 带应用内同款 i18n 的挂载，缺失键不告警 */
const i18n = createI18n({
  legacy: false,
  locale: "zh-CN",
  messages: { "zh-CN": zhCN },
  missingWarn: false,
  fallbackWarn: false,
});

const mountHeader = (props: { title: string; subtitle?: string; showMore?: boolean }) =>
  mount(SectionHeader, {
    props,
    global: {
      plugins: [i18n],
      stubs: { IconLucideChevronRight: true },
    },
  });

describe("SectionHeader 区块头", () => {
  it("渲染标题与副标题", () => {
    const wrapper = mountHeader({ title: "推荐歌单", subtitle: "大家都在听" });
    expect(wrapper.text()).toContain("推荐歌单");
    expect(wrapper.text()).toContain("大家都在听");
  });

  it("无副标题时不渲染副标题元素", () => {
    const wrapper = mountHeader({ title: "雷达歌单" });
    expect(wrapper.find("p").exists()).toBe(false);
  });

  it("默认省略「查看全部」", () => {
    const wrapper = mountHeader({ title: "新碟上架" });
    expect(wrapper.find("button").exists()).toBe(false);
  });

  it("showMore 时展示「查看全部」并派发 more", async () => {
    const wrapper = mountHeader({ title: "歌手推荐", showMore: true });
    const button = wrapper.get("button");
    expect(button.text()).toContain("查看全部");
    await button.trigger("click");
    expect(wrapper.emitted("more")).toHaveLength(1);
  });
});
