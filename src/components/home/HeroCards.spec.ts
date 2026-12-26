import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import zhCN from "@/i18n/locales/zh-CN.json";
import HeroCards from "./HeroCards.vue";
import type { HeroContent } from "@/composables/home/useDailyRecommend";

/** 每日推荐 hero 内容 */
const HERO: HeroContent = {
  kind: "daily",
  tag: "每日推荐",
  title: "从「晴天」听起",
  subtitle: "根据你的口味精选 · 30 首",
  cover: "cover://demo.jpg",
};

/** 带应用内同款 i18n 的实例 */
const i18n = createI18n({
  legacy: false,
  locale: "zh-CN",
  messages: { "zh-CN": zhCN },
  missingWarn: false,
  fallbackWarn: false,
});

/** 挂载 HeroCards，统一透传 SCard/SButton 等应用内自动注册组件 */
const mountCards = (props: { hero: HeroContent | null; loading?: boolean }) =>
  mount(HeroCards, {
    props,
    global: {
      plugins: [i18n],
      stubs: {
        SCard: { template: "<div class='s-card'><slot /></div>" },
        SImg: {
          props: ["src", "alt"],
          template: "<img class='s-img' :src='src' :alt='alt' />",
        },
        STag: { template: "<span class='s-tag'><slot /></span>" },
        SButton: {
          template: "<button class='s-button'><slot name=\"icon\" /></button>",
        },
        IconLucidePlay: true,
        IconLucideListPlus: true,
      },
    },
  });

describe("HeroCards 每日推荐大卡", () => {
  it("渲染角标、封面、文案与两个操作按钮", () => {
    const wrapper = mountCards({ hero: HERO });
    expect(wrapper.findAll(".s-card")).toHaveLength(1);
    expect(wrapper.find(".s-tag").text()).toBe("每日推荐");
    const cover = wrapper.get("img.s-img");
    expect(cover.attributes("src")).toBe("cover://demo.jpg");
    expect(cover.attributes("alt")).toBe("从「晴天」听起");
    expect(wrapper.text()).toContain("从「晴天」听起");
    expect(wrapper.text()).toContain("根据你的口味精选 · 30 首");
    expect(wrapper.findAll("button")).toHaveLength(2);
  });

  it("点击播放按钮派发 play 且不冒泡触发卡片行为", async () => {
    const wrapper = mountCards({ hero: HERO });
    await wrapper.findAll("button")[0].trigger("click");
    expect(wrapper.emitted("play")).toHaveLength(1);
    expect(wrapper.emitted("addQueue")).toBeUndefined();
  });

  it("点击加队列按钮派发 addQueue", async () => {
    const wrapper = mountCards({ hero: HERO });
    await wrapper.findAll("button")[1].trigger("click");
    expect(wrapper.emitted("addQueue")).toHaveLength(1);
    expect(wrapper.emitted("play")).toBeUndefined();
  });

  it("hero 无数据且非加载中时整区不渲染", () => {
    const wrapper = mountCards({ hero: null });
    expect(wrapper.findAll(".s-card")).toHaveLength(0);
    expect(wrapper.text()).toBe("");
  });

  it("加载中展示 hero 骨架（封面块 + 文案条 + 按钮占位）且不渲染卡片", () => {
    const wrapper = mountCards({ hero: null, loading: true });
    expect(wrapper.findAll(".s-card")).toHaveLength(0);
    const pulses = wrapper.findAll(".animate-pulse");
    expect(pulses.length).toBeGreaterThanOrEqual(5);
    // 封面骨架块与两个圆形按钮占位
    expect(wrapper.find(".size-28.animate-pulse").exists()).toBe(true);
    expect(wrapper.findAll(".size-9.animate-pulse")).toHaveLength(2);
  });
});
