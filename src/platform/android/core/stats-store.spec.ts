import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

const state = vi.hoisted(() => ({
  exists: vi.fn(),
  readText: vi.fn(),
  writeJsonFile: vi.fn(),
}));

vi.mock("../plugins/store", () => ({
  storePlugin: {
    exists: state.exists,
    readText: state.readText,
  },
}));

vi.mock("./json-file", () => ({
  writeJsonFile: state.writeJsonFile,
}));

vi.mock("./paths", () => ({
  dataPath: async (...segments: string[]) => `/data/${segments.join("/")}`,
}));

const track: Track = {
  id: "t1",
  source: "local",
  title: "歌曲",
  artists: [{ name: "歌手" }],
  duration: 1000,
};

const validStats = () => ({
  version: 1,
  totals: { playCount: 1, listenedMs: 1000 },
  plays: [{ track, startedAt: 100, listenedMs: 1000 }],
  favorites: [],
});

/** 固定在本地时间 2026-12-23（周三）12:00，本周一零点为 2026-12-21 */
const statsAt = (plays: { startedAt: number; listenedMs: number }[]) => ({
  version: 1,
  totals: { playCount: plays.length, listenedMs: plays.reduce((s, p) => s + p.listenedMs, 0) },
  plays: plays.map((play) => ({ track, ...play })),
  favorites: [],
});

describe("Android 播放统计汇总聚合", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 23, 12, 0, 0));
    state.exists.mockReset().mockResolvedValue({ exists: true });
    state.writeJsonFile.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** 从给定统计快照读取汇总 */
  const summaryOf = async (snapshot: ReturnType<typeof statsAt>) => {
    state.readText.mockReset().mockResolvedValue({ text: JSON.stringify(snapshot) });
    const { getStatsSummary } = await import("./stats-store");
    return getStatsSummary();
  };

  it("今日与本周时长按本地零点和本周一划分", async () => {
    const local = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
    const summary = await summaryOf(
      statsAt([
        { startedAt: local(23, 9), listenedMs: 100 },
        { startedAt: local(22, 8), listenedMs: 2000 },
        { startedAt: local(21, 7), listenedMs: 300 },
        { startedAt: local(20, 12), listenedMs: 4000 },
      ]),
    );
    expect(summary.todayListenedMs).toBe(100);
    expect(summary.weekListenedMs).toBe(2400);
    expect(summary.lastWeekListenedMs).toBe(4000);
    expect(summary.weekPlayCount).toBe(3);
  });

  it("连续天数今天与昨天累加且不足一天记为一天", async () => {
    const local = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
    const summary = await summaryOf(
      statsAt([
        { startedAt: local(23, 9), listenedMs: 100 },
        { startedAt: local(22, 8), listenedMs: 100 },
      ]),
    );
    expect(summary.streakDays).toBe(2);
  });

  it("连续天数断链后只从今天重新计数", async () => {
    const local = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
    const summary = await summaryOf(
      statsAt([
        { startedAt: local(23, 9), listenedMs: 100 },
        { startedAt: local(20, 8), listenedMs: 100 },
        { startedAt: local(19, 8), listenedMs: 100 },
      ]),
    );
    expect(summary.streakDays).toBe(1);
  });
});

describe("Android 播放统计文件保护", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    state.exists.mockReset().mockResolvedValue({ exists: false });
    state.readText.mockReset();
    state.writeJsonFile.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("统计文件不存在时从空状态开始并正常落盘", async () => {
    const { getStatsSummary, recordFavorite, recordPlay } = await import("./stats-store");
    expect(await getStatsSummary()).toMatchObject({
      totalPlayCount: 0,
      totalListenedMs: 0,
    });
    expect(state.exists).toHaveBeenCalledWith({ path: "/data/stats.json" });

    recordPlay({ track, startedAt: 100, listenedMs: 500 });
    recordFavorite({ track, action: "add" });
    await vi.advanceTimersByTimeAsync(1000);

    expect(state.writeJsonFile).toHaveBeenCalledTimes(1);
    expect(state.writeJsonFile).toHaveBeenCalledWith(
      "/data/stats.json",
      expect.objectContaining({
        version: 1,
        totals: { playCount: 1, listenedMs: 500 },
        plays: [{ track, startedAt: 100, listenedMs: 500 }],
        favorites: [expect.objectContaining({ track, action: "add" })],
      }),
    );
  });

  it("统计文件 JSON 损坏时保持原文件不动并停止后续写入", async () => {
    state.exists.mockResolvedValue({ exists: true });
    state.readText.mockResolvedValue({ text: "{broken" });
    const { getStatsSummary, recordPlay } = await import("./stats-store");

    expect(await getStatsSummary()).toMatchObject({
      totalPlayCount: 0,
      totalListenedMs: 0,
    });
    recordPlay({ track, startedAt: 100, listenedMs: 500 });
    await vi.advanceTimersByTimeAsync(5000);

    expect(state.writeJsonFile).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(
      "[android] 统计文件损坏，已停止写入以保留原文件",
      expect.any(SyntaxError),
    );
  });

  it("统计文件结构无效时保持原文件不动并停止后续写入", async () => {
    state.exists.mockResolvedValue({ exists: true });
    state.readText.mockResolvedValue({
      text: JSON.stringify({
        version: 1,
        totals: { playCount: 1, listenedMs: 1000 },
        plays: [{ track: { id: "t1" }, startedAt: 100, listenedMs: 1000 }],
        favorites: [],
      }),
    });
    const { getStatsSummary, recordPlay } = await import("./stats-store");

    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 0 });
    expect(state.exists).toHaveBeenCalledTimes(1);
    recordPlay({ track, startedAt: 100, listenedMs: 500 });
    await vi.advanceTimersByTimeAsync(5000);

    expect(state.exists).toHaveBeenCalledTimes(1);
    expect(state.writeJsonFile).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith("[android] 统计文件结构无效，已停止写入以保留原文件");
  });

  it("读取统计文件失败时按空状态展示但禁止覆盖原文件", async () => {
    state.exists.mockRejectedValue(new Error("io"));
    const { getStatsSummary, recordPlay } = await import("./stats-store");

    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 0 });
    recordPlay({ track, startedAt: 100, listenedMs: 500 });
    await vi.advanceTimersByTimeAsync(5000);

    expect(state.writeJsonFile).not.toHaveBeenCalled();
  });

  it("统计文件有效时保留已有记录并继续累加", async () => {
    state.exists.mockResolvedValue({ exists: true });
    state.readText.mockResolvedValue({ text: JSON.stringify(validStats()) });
    const { getStatsSummary, recordPlay } = await import("./stats-store");

    expect(await getStatsSummary()).toMatchObject({
      totalPlayCount: 1,
      totalListenedMs: 1000,
    });
    recordPlay({ track, startedAt: 200, listenedMs: 1500 });
    await vi.advanceTimersByTimeAsync(1000);

    expect(state.writeJsonFile).toHaveBeenCalledWith(
      "/data/stats.json",
      expect.objectContaining({
        totals: { playCount: 2, listenedMs: 2500 },
        plays: [
          { track, startedAt: 100, listenedMs: 1000 },
          { track, startedAt: 200, listenedMs: 1500 },
        ],
      }),
    );
  });

  it("首次 exists 抛错后记录触发重试并恢复落盘", async () => {
    state.exists.mockRejectedValueOnce(new Error("io")).mockResolvedValue({ exists: true });
    state.readText.mockResolvedValue({ text: JSON.stringify(validStats()) });
    const { getStatsSummary, recordPlay } = await import("./stats-store");

    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 0, totalListenedMs: 0 });
    expect(state.exists).toHaveBeenCalledTimes(1);

    recordPlay({ track, startedAt: 200, listenedMs: 1500 });
    await vi.advanceTimersByTimeAsync(1000);

    expect(state.exists).toHaveBeenCalledTimes(2);
    expect(state.writeJsonFile).toHaveBeenCalledTimes(1);
    expect(state.writeJsonFile).toHaveBeenCalledWith(
      "/data/stats.json",
      expect.objectContaining({
        totals: { playCount: 2, listenedMs: 2500 },
        plays: [
          { track, startedAt: 100, listenedMs: 1000 },
          { track, startedAt: 200, listenedMs: 1500 },
        ],
      }),
    );
    expect(await getStatsSummary()).toMatchObject({
      totalPlayCount: 2,
      totalListenedMs: 2500,
    });
    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 2 });
    expect(state.writeJsonFile).toHaveBeenCalledTimes(1);
  });

  it("首次 readText 抛错后重试合并待记播放与收藏且不重复", async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
    state.exists.mockResolvedValue({ exists: true });
    state.readText
      .mockRejectedValueOnce(new Error("io"))
      .mockResolvedValue({ text: JSON.stringify(validStats()) });
    const { getStatsSummary, recordFavorite, recordPlay } = await import("./stats-store");

    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 0 });
    recordPlay({ track, startedAt: 200, listenedMs: 1500 });
    recordFavorite({ track, action: "add" });
    await vi.advanceTimersByTimeAsync(1000);

    expect(state.exists).toHaveBeenCalledTimes(2);
    expect(state.writeJsonFile).toHaveBeenCalledTimes(1);
    expect(state.writeJsonFile).toHaveBeenCalledWith(
      "/data/stats.json",
      expect.objectContaining({
        totals: { playCount: 2, listenedMs: 2500 },
        plays: [
          { track, startedAt: 100, listenedMs: 1000 },
          { track, startedAt: 200, listenedMs: 1500 },
        ],
        favorites: [expect.objectContaining({ track, action: "add" })],
      }),
    );
    expect(await getStatsSummary()).toMatchObject({
      totalPlayCount: 2,
      totalListenedMs: 2500,
      weekFavoriteAdds: 1,
    });
    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 2, weekFavoriteAdds: 1 });
    expect(state.writeJsonFile).toHaveBeenCalledTimes(1);
  });

  it("JSON 解析失败视为可能半写，后续读取重试成功恢复", async () => {
    state.exists.mockResolvedValue({ exists: true });
    state.readText
      .mockResolvedValueOnce({ text: "{broken" })
      .mockResolvedValue({ text: JSON.stringify(validStats()) });
    const { getStatsSummary, recordPlay } = await import("./stats-store");

    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 0 });
    expect(state.exists).toHaveBeenCalledTimes(1);

    recordPlay({ track, startedAt: 200, listenedMs: 1500 });
    await vi.advanceTimersByTimeAsync(1000);

    expect(state.exists).toHaveBeenCalledTimes(2);
    expect(state.writeJsonFile).toHaveBeenCalledTimes(1);
    expect(state.writeJsonFile).toHaveBeenCalledWith(
      "/data/stats.json",
      expect.objectContaining({
        totals: { playCount: 2, listenedMs: 2500 },
        plays: [
          { track, startedAt: 100, listenedMs: 1000 },
          { track, startedAt: 200, listenedMs: 1500 },
        ],
      }),
    );
    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 2 });
  });

  it("读取失败后再次读取可触发重试并恢复已有统计", async () => {
    state.exists.mockResolvedValue({ exists: true });
    state.readText
      .mockRejectedValueOnce(new Error("io"))
      .mockResolvedValue({ text: JSON.stringify(validStats()) });
    const { getStatsSummary, recordPlay } = await import("./stats-store");

    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 0 });
    expect(await getStatsSummary()).toMatchObject({
      totalPlayCount: 1,
      totalListenedMs: 1000,
    });
    expect(state.exists).toHaveBeenCalledTimes(2);

    recordPlay({ track, startedAt: 200, listenedMs: 1500 });
    await vi.advanceTimersByTimeAsync(1000);

    expect(state.writeJsonFile).toHaveBeenCalledTimes(1);
    expect(state.writeJsonFile).toHaveBeenCalledWith(
      "/data/stats.json",
      expect.objectContaining({
        totals: { playCount: 2, listenedMs: 2500 },
        plays: [
          { track, startedAt: 100, listenedMs: 1000 },
          { track, startedAt: 200, listenedMs: 1500 },
        ],
      }),
    );
  });

  it("多次瞬态失败后成功恢复时待记事件只合并一次", async () => {
    state.exists.mockResolvedValue({ exists: true });
    state.readText
      .mockRejectedValueOnce(new Error("io"))
      .mockResolvedValueOnce({ text: "{broken" })
      .mockResolvedValue({ text: JSON.stringify(validStats()) });
    const { getStatsSummary, recordPlay } = await import("./stats-store");

    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 0 });
    recordPlay({ track, startedAt: 200, listenedMs: 1500 });
    await vi.advanceTimersByTimeAsync(0);

    expect(state.exists).toHaveBeenCalledTimes(2);
    expect(state.writeJsonFile).not.toHaveBeenCalled();

    expect(await getStatsSummary()).toMatchObject({
      totalPlayCount: 2,
      totalListenedMs: 2500,
    });
    await vi.advanceTimersByTimeAsync(1000);

    expect(state.writeJsonFile).toHaveBeenCalledTimes(1);
    expect(state.writeJsonFile).toHaveBeenCalledWith(
      "/data/stats.json",
      expect.objectContaining({
        totals: { playCount: 2, listenedMs: 2500 },
        plays: [
          { track, startedAt: 100, listenedMs: 1000 },
          { track, startedAt: 200, listenedMs: 1500 },
        ],
      }),
    );
    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 2 });
  });

  it("持续 JSON 损坏时有界重试后保持只读且不覆盖原文件", async () => {
    state.exists.mockResolvedValue({ exists: true });
    state.readText.mockResolvedValue({ text: "{broken" });
    const { getStatsSummary, recordPlay } = await import("./stats-store");

    for (let i = 0; i < 7; i += 1) {
      expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 0 });
    }
    expect(state.exists).toHaveBeenCalledTimes(5);

    recordPlay({ track, startedAt: 100, listenedMs: 500 });
    await vi.advanceTimersByTimeAsync(5000);

    expect(state.exists).toHaveBeenCalledTimes(5);
    expect(state.writeJsonFile).not.toHaveBeenCalled();
    expect(await getStatsSummary()).toMatchObject({ totalPlayCount: 0 });
  });
});
