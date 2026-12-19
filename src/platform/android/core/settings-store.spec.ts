import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const setPref = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("../plugins/store", () => ({
  storePlugin: { setPref },
}));

const SETTINGS_KEY = "splayer:settings";
const TRANSLATION_PATH = "system.notificationLyricShowTranslation";

describe("Android 配置中的通知栏翻译选项", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.resetModules();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("默认关闭，保持通知栏歌词原有显示行为", async () => {
    const { loadConfig } = await import("./settings-store");

    expect(loadConfig().system.notificationLyricShowTranslation).toBe(false);
  });

  it("切换后写入 localStorage，重新装载模块仍保留设置", async () => {
    const firstStore = await import("./settings-store");
    firstStore.setConfigValue(TRANSLATION_PATH, true);

    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)!) as {
      system: Record<string, unknown>;
    };
    expect(saved.system.notificationLyricShowTranslation).toBe(true);

    vi.resetModules();
    const reloadedStore = await import("./settings-store");
    expect(reloadedStore.getConfigValue(TRANSLATION_PATH)).toBe(true);
  });

  it("旧配置没有该字段时与默认值合并为关闭，并保留通知栏歌词开关", async () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        system: {
          notificationLyricAsTitle: true,
        },
      }),
    );
    const { loadConfig } = await import("./settings-store");
    const system = loadConfig().system;

    expect(system.notificationLyricAsTitle).toBe(true);
    expect(system.notificationLyricShowTranslation).toBe(false);
  });
});
