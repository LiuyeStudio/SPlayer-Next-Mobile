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
                    description: "仅显示已登录平台",
                    loading: "检查中",
                    empty: "请先登录",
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

  it("只提供已登录平台，并自动将失效偏好切到已登录平台", async () => {
    mocks.profiles.qqmusic = profile;
    mocks.profiles.kugou = profile;
    const wrapper = mountSelector();
    await flushPromises();

    const select = wrapper.getComponent(SelectStub);
    expect(select.props("options")).toEqual([
      { value: "qqmusic", label: "QQ音乐" },
      { value: "kugou", label: "酷狗音乐" },
    ]);
    expect(select.props("modelValue")).toBe("qqmusic");
    expect(getOnlineRoutingPreferences().preferredPlatform).toBe("qqmusic");
    wrapper.unmount();
  });

  it("拒绝选择未登录平台，退出当前平台后切到其余已登录平台", async () => {
    mocks.profiles.qqmusic = profile;
    mocks.profiles.kugou = profile;
    setOnlineRoutingPreferences({ preferredPlatform: "kugou" });
    const wrapper = mountSelector();
    await flushPromises();
    const select = wrapper.getComponent(SelectStub);

    select.vm.$emit("update:modelValue", "netease");
    await nextTick();
    expect(getOnlineRoutingPreferences().preferredPlatform).toBe("kugou");

    delete mocks.profiles.kugou;
    await nextTick();
    const remainingOptions = select.props("options") as SSelectOption[];
    expect(remainingOptions.map((item) => item.value)).toEqual(["qqmusic"]);
    expect(getOnlineRoutingPreferences().preferredPlatform).toBe("qqmusic");
    wrapper.unmount();
  });

  it("没有已登录平台时禁用选择器", async () => {
    const wrapper = mountSelector();
    await flushPromises();
    const select = wrapper.getComponent(SelectStub);
    expect(select.props("options")).toEqual([]);
    expect(select.props("disabled")).toBe(true);
    expect(select.props("modelValue")).toBe("");
    wrapper.unmount();
  });
});
