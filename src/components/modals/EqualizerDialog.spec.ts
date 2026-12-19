import { mount, flushPromises } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, reactive, nextTick } from "vue";
import { createI18n } from "vue-i18n";
import EqualizerDialog from "./EqualizerDialog.vue";

const mocks = vi.hoisted(() => ({
  platform: "android" as "android" | "desktop",
  settings: null as null | Record<string, any>,
  setSystem: vi.fn(),
}));

vi.mock("@/platform/detect", () => ({
  detectPlatform: () => mocks.platform,
}));

vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => mocks.settings,
}));

const SSlider = defineComponent({
  name: "SSlider",
  props: { modelValue: Number, min: Number, max: Number },
  emits: ["change", "drag-end"],
  template: '<div class="slider-stub"></div>',
});

/** 挂载均衡器面板，桌面与 Android 共用同一套弹窗壳 */
const mountDialog = (open = true) =>
  mount(EqualizerDialog, {
    props: { open },
    global: {
      plugins: [
        createI18n({ legacy: false, locale: "zh-CN", missingWarn: false, fallbackWarn: false }),
      ],
      components: {
        SDialog: { template: '<div><slot /><slot name="footer" :close="() => {}" /></div>' },
        SCard: { template: "<div><slot /></div>" },
        SDivider: { template: "<hr />" },
        SSwitch: { template: "<button />" },
        SSelect: { template: "<div />" },
        SButton: { template: "<button><slot /></button>" },
        SSlider,
      },
    },
  });

/**
 * 初始化指定平台和前置增益的模拟设置
 * @param preamp - 初始前置增益
 * @param platform - 当前模拟平台
 */
const resetSettings = (preamp: number, platform: "android" | "desktop") => {
  mocks.platform = platform;
  mocks.setSystem.mockReset();
  mocks.setSystem.mockImplementation(async (key: string, value: unknown) => {
    if (key === "player.equalizer.preamp" && mocks.settings) {
      mocks.settings.system.player.equalizer.preamp = value;
    }
  });
  mocks.settings = reactive({
    system: {
      player: {
        equalizer: {
          enabled: true,
          preset: "custom",
          bands: [0, 1, 2, 3, 4, 5, 4, 3, 2, 1],
          preamp,
        },
      },
    },
    setSystem: mocks.setSystem,
  });
};

describe("均衡器前置增益的平台范围", () => {
  beforeEach(() => resetSettings(-6, "android"));

  it("Android 打开面板时把旧存档负前置增益归零并写回", async () => {
    const wrapper = mountDialog();
    await flushPromises();
    const preamp = wrapper.findAllComponents(SSlider)[0];

    expect(preamp.props("min")).toBe(0);
    expect(preamp.props("max")).toBe(12);
    expect(preamp.props("modelValue")).toBe(0);
    expect(mocks.setSystem).toHaveBeenCalledWith("player.equalizer.preamp", 0);
    expect(wrapper.text()).toContain("0dB");
    expect(wrapper.text()).not.toContain("-6dB");
  });

  it("Android 从关闭切换为打开时也归一化旧值", async () => {
    const wrapper = mountDialog(false);
    await flushPromises();
    expect(mocks.setSystem).not.toHaveBeenCalled();

    await wrapper.setProps({ open: true });
    await flushPromises();
    expect(mocks.setSystem).toHaveBeenCalledWith("player.equalizer.preamp", 0);
  });

  it("Android 提交时再次限制为不小于 0，负值不会下发给原生", async () => {
    const wrapper = mountDialog();
    await flushPromises();
    const preamp = wrapper.findAllComponents(SSlider)[0];
    mocks.setSystem.mockClear();

    preamp.vm.$emit("change", -5);
    await nextTick();
    expect(wrapper.text()).toContain("-5dB");
    preamp.vm.$emit("drag-end");
    await nextTick();

    expect(mocks.setSystem).toHaveBeenCalledWith("player.equalizer.preamp", 0);
    expect(preamp.props("modelValue")).toBe(0);
    expect(wrapper.text()).toContain("0dB");
  });

  it("桌面保留 -12 至 12 dB 范围与旧负值", async () => {
    resetSettings(-6, "desktop");
    const wrapper = mountDialog();
    await flushPromises();
    const preamp = wrapper.findAllComponents(SSlider)[0];

    expect(preamp.props("min")).toBe(-12);
    expect(preamp.props("modelValue")).toBe(-6);
    expect(mocks.setSystem).not.toHaveBeenCalled();

    preamp.vm.$emit("change", -9);
    await nextTick();
    preamp.vm.$emit("drag-end");
    await nextTick();
    expect(mocks.setSystem).toHaveBeenCalledWith("player.equalizer.preamp", -9);
    expect(preamp.props("modelValue")).toBe(-9);
  });
});
