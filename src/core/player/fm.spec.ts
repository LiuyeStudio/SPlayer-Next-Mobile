import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({
  status: { fmOptions: undefined as { mode?: string; submode?: string } | undefined },
  submitFmTrash: vi.fn(),
  fetchPersonalFmTracks: vi.fn(),
  resolveActivePersonalFmProvider: vi.fn(),
}));

vi.mock("@/stores/status", () => ({ useStatusStore: () => mocks.status }));
vi.mock("@/apis/recommend/netease", () => ({ submitFmTrash: mocks.submitFmTrash }));
vi.mock("@/platform/android/online/recommend/personalFm", () => ({
  fetchPersonalFmTracks: mocks.fetchPersonalFmTracks,
  resolveActivePersonalFmProvider: mocks.resolveActivePersonalFmProvider,
}));

/** 重新加载 FM 状态机，避免池内容跨测试残留 */
const loadFm = async () => {
  vi.resetModules();
  return import("./fm");
};

const tracks = [
  { id: "fm-1", title: "第一首" },
  { id: "fm-2", title: "第二首" },
] as unknown as Track[];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.status.fmOptions = undefined;
});

describe("私人 FM 状态机的提供方选择", () => {
  it("当前路由没有可用 FM 提供方时保持静默，不请求也无法进入 FM", async () => {
    mocks.resolveActivePersonalFmProvider.mockReturnValue(null);
    const fm = await loadFm();

    await expect(fm.start()).resolves.toBeNull();
    await expect(fm.next()).resolves.toBeNull();
    expect(fm.hasTracks()).toBe(false);
    expect(mocks.fetchPersonalFmTracks).not.toHaveBeenCalled();
    expect(mocks.resolveActivePersonalFmProvider).toHaveBeenCalled();
  });

  it("网易云可用时经统一提供方拉取曲目并正常起播", async () => {
    mocks.resolveActivePersonalFmProvider.mockReturnValue("netease");
    mocks.fetchPersonalFmTracks.mockResolvedValue(tracks);
    const fm = await loadFm();

    await expect(fm.start({ mode: "FOCUS" as never })).resolves.toBe(tracks[0]);
    expect(mocks.fetchPersonalFmTracks).toHaveBeenCalledWith("netease", mocks.status.fmOptions);
    expect(fm.current()).toBe(tracks[0]);
    await expect(fm.next()).resolves.toBe(tracks[1]);
  });
});
