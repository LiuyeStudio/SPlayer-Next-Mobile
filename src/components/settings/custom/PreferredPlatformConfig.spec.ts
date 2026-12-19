import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, nextTick, reactive, type PropType } from "vue";
import { createI18n } from "vue-i18n";
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import type { Platform, PlatformProfile } from "@shared/types/platform";
import {
  getOnlineRoutingPreferences,
  resetOnlineRoutingPreferencesForTest,
  setOnlineRoutingPreferences,
} from "@/platform/online/preferences";
import PreferredPlatformConfig from "./PreferredPlatformConfig.vue";

const mocks = vi.hoisted(() => ({
  profiles: {} as Partial<Record<Platform, PlatformProfile>>,
}));

vi.mock("@/stores/data", () => ({
  useDataStore: () => ({
    getPlatformProfile: (platform: Platform) => mocks.profiles[platform] ?? null,
    setPlatformProfile: (platform: Platform, profile: PlatformProfile | null) => {
      if (profile) mocks.profiles[platform] = profile;
      else delete mocks.profiles[platform];
    },
  }),
}));
vi.mock("@/apis/login/platform", () => ({
  getPlatformAccountAdapter: (platform: Platform) => ({
    fetchProfile: async () => mocks.profiles[platform] ?? null,
  }),
}));

const SelectStub = defineComponent({
  name: "SSelect",
  props: {
    modelValue: {
      type: [String, Number, Boolean] as PropType<string | number | boolean>,
      default: "",
    },
    options: { type: Array as PropType<SSelectOption[]>, default: () => [] },
    disabled: Boolean,
    placeholder: { type: String, default: "" },
  },
  emits: ["update:modelValue"],
  template:
    "<div class='select' :data-disabled='disabled' :data-placeholder='placeholder'>{{ options.map((item) => item.label).join(',') }}</div>",
});

const profile: PlatformProfile = {
  userId: "10001",
  nickname: "测试用户",
  avatarUrl: "",
  isVip: false,
};

/** 挂载在线平台选择器 */
const mountSelector = () =>
  mount(PreferredPlatformConfig, {
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: "zh-CN",
          messages: {
            "zh-CN": {
              settings: {
                platformLogin: {
                  platform: {
                    netease: "网易云音乐",
                    qqmusic: "QQ音乐",
                    kugou: "酷狗音乐",
                    kuwo: "酷我音乐",
                    migu: "咪咕音乐",
                  },
                  preferredPlatform: {
                    label: "在线功能平台",
                    description: "未登录的平台也可选择",
                    notLoggedIn: "{name} 未登录",
                  },
                },
              },
            },
          },
        }),
      ],
      stubs: { SSelect: SelectStub },
    },
  });

describe("在线功能平台选择", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.profiles = reactive({});
    resetOnlineRoutingPreferencesForTest();
  });

  it("始终提供全部平台，并用标签区分登录状态", async () => {
    mocks.profiles.qqmusic = profile;
    mocks.profiles.kugou = profile;
    const wrapper = mountSelector();
    await flushPromises();

    const select = wrapper.getComponent(SelectStub);
    expect(select.props("options")).toEqual([
      { value: "netease", label: "网易云音乐 未登录" },
      { value: "qqmusic", label: "QQ音乐" },
      { value: "kugou", label: "酷狗音乐" },
      { value: "kuwo", label: "酷我音乐 未登录" },
      { value: "migu", label: "咪咕音乐 未登录" },
    ]);
    expect(select.props("modelValue")).toBe("netease");
    expect(select.props("disabled")).toBe(false);
    expect(getOnlineRoutingPreferences().preferredPlatform).toBe("netease");
    wrapper.unmount();
  });

  it("允许选择并持久化未登录平台，登录状态变化不会改选", async () => {
    const wrapper = mountSelector();
    await flushPromises();
    const select = wrapper.getComponent(SelectStub);

    select.vm.$emit("update:modelValue", "migu");
    await nextTick();
    expect(getOnlineRoutingPreferences().preferredPlatform).toBe("migu");
    expect(select.props("modelValue")).toBe("migu");
    expect(JSON.parse(localStorage.getItem("splayer.online-routing.v1") ?? "{}")).toMatchObject({
      preferredPlatform: "migu",
    });

    mocks.profiles.qqmusic = profile;
    mocks.profiles.netease = profile;
    await nextTick();
    const updatedOptions = select.props("options") as SSelectOption[];
    expect(updatedOptions.find((item) => item.value === "netease")?.label).toBe("网易云音乐");
    expect(updatedOptions.find((item) => item.value === "migu")?.label).toBe("咪咕音乐 未登录");
    expect(getOnlineRoutingPreferences().preferredPlatform).toBe("migu");

    delete mocks.profiles.qqmusic;
    delete mocks.profiles.netease;
    await nextTick();
    expect(getOnlineRoutingPreferences().preferredPlatform).toBe("migu");
    expect(select.props("modelValue")).toBe("migu");
    wrapper.unmount();
  });

  it("恢复持久化的未登录偏好并响应外部偏好变化", async () => {
    localStorage.setItem(
      "splayer.online-routing.v1",
      JSON.stringify({ preferredPlatform: "kuwo", fallbackToNetease: true }),
    );
    resetOnlineRoutingPreferencesForTest();
    const wrapper = mountSelector();
    await flushPromises();
    const select = wrapper.getComponent(SelectStub);

    expect(getOnlineRoutingPreferences().preferredPlatform).toBe("kuwo");
    expect(select.props("modelValue")).toBe("kuwo");
    expect(
      (select.props("options") as SSelectOption[]).find((item) => item.value === "kuwo"),
    ).toEqual({ value: "kuwo", label: "酷我音乐 未登录" });
    expect(select.props("disabled")).toBe(false);

    setOnlineRoutingPreferences({ preferredPlatform: "migu" });
    await nextTick();
    expect(select.props("modelValue")).toBe("migu");
    wrapper.unmount();
  });

  it("忽略选择器提交的无效平台值", async () => {
    const wrapper = mountSelector();
    await flushPromises();
    const select = wrapper.getComponent(SelectStub);

    select.vm.$emit("update:modelValue", "unknown");
    select.vm.$emit("update:modelValue", 123);
    await nextTick();
    expect(getOnlineRoutingPreferences().preferredPlatform).toBe("netease");
    expect(select.props("modelValue")).toBe("netease");
    wrapper.unmount();
  });
});
