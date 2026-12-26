import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { flushPromises } from "@vue/test-utils";
import type { UpdateEvent, UpdateState } from "@shared/types/update";

const mocks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), push: vi.fn() }));
vi.mock("@/composables/useToast", () => ({ toast: mocks }));
vi.mock("@/i18n", () => ({ default: { global: { t: (key: string) => key } } }));
vi.mock("@/platform/capabilities", () => ({ platform: "android" }));
vi.mock("@/router", () => ({
  default: { currentRoute: { value: { path: "/" } }, push: mocks.push },
}));

const settings = vi.hoisted(() => ({
  system: { update: { ignoredVersion: "" } },
  setSystem: vi.fn(),
  ensureSystemLoaded: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/stores/settings", () => ({ useSettingsStore: () => settings }));

const initial: UpdateState = {
  revision: 1,
  channel: "stable",
  phase: "idle",
  mode: "inApp",
  meta: null,
  percent: 0,
  bytes: 0,
  total: 0,
  error: null,
};
const meta = {
  version: "2.0.0",
  releaseNotes: "",
  releaseDate: "",
  size: 1024,
  releaseUrl: "https://github.com/SPlayer-Dev/SPlayer-Next/releases/tag/v2.0.0",
};
let event!: (event: UpdateEvent) => void;
let api: {
  getState: ReturnType<typeof vi.fn>;
  check: ReturnType<typeof vi.fn>;
  download: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  setActivePinia(createPinia());
  api = {
    getState: vi.fn().mockResolvedValue(initial),
    check: vi.fn().mockResolvedValue(initial),
    download: vi.fn().mockResolvedValue(initial),
  };
  Object.assign(window, {
    api: {
      update: {
        ...api,
        onEvent: (callback: typeof event) => {
          event = callback;
          return vi.fn();
        },
      },
    },
  });
});

describe("Android 端更新进度并入下载管理", () => {
  it("原生要求打开进度时跳转下载管理页而不是展开弹窗", async () => {
    const { useUpdateStore } = await import("./update");
    const store = useUpdateStore();
    await flushPromises();

    event({ state: { ...initial, revision: 2, phase: "downloading", meta }, openProgress: true });
    expect(mocks.push).toHaveBeenCalledWith("/download");
    expect(store.progressOpen).toBe(false);
  });

  it("开始下载不打开弹窗，改由下载管理页任务卡承载", async () => {
    const { useUpdateStore } = await import("./update");
    const store = useUpdateStore();
    await flushPromises();
    event({
      state: { ...initial, revision: 2, phase: "available", meta },
      notification: "available",
    });

    api.download.mockResolvedValue({ ...initial, revision: 3, phase: "downloading", meta });
    store.startDownload();
    await flushPromises();

    expect(mocks.push).toHaveBeenCalledWith("/download");
    expect(store.progressOpen).toBe(false);
    expect(store.downloadIconVisible).toBe(true);
  });

  it("冷启动恢复进行中的下载时只保留角标，不自动跳页", async () => {
    api.getState.mockResolvedValue({ ...initial, phase: "downloading", percent: 30, meta });
    const { useUpdateStore } = await import("./update");
    const store = useUpdateStore();
    await flushPromises();

    expect(mocks.push).not.toHaveBeenCalled();
    expect(store.progressOpen).toBe(false);
    expect(store.downloadIconVisible).toBe(true);
  });
});
