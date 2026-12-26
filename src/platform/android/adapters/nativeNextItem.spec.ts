import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({
  state: {
    queue: [] as Track[],
    playIndex: 0,
    repeatMode: "list",
    shuffleMode: "off",
    fmMode: false,
    trackLoading: false,
    state: "playing",
  },
  player: {
    setRepeatMode: vi.fn(async (_options: { mode: string }) => undefined),
    clearNextItem: vi.fn(async () => undefined),
    syncNativeQueueSnapshot: vi.fn(async () => undefined),
    setNextItems: vi.fn(async (options: { items: Array<Record<string, unknown>> }) => ({
      entries: options.items.map((item) => ({
        mediaId: item.mediaId,
        lyricKey: item.lyricKey,
      })),
    })),
  },
}));

vi.mock("vue", () => ({ watch: vi.fn() }));
vi.mock("@/core/player/candidate", () => ({
  getNextTrackCandidate: ({ queue, playIndex }: { queue: Track[]; playIndex: number }) => {
    const next = (playIndex + 1) % queue.length;
    return { track: queue[next], index: next };
  },
}));
vi.mock("@/services/audioSource", () => ({
  resolveTrackSource: async (track: Track) => ({ source: `file:///music/${track.id}.mp3` }),
}));
vi.mock("@/stores/queue", () => ({
  queue: {
    get value() {
      return mocks.state.queue;
    },
  },
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({
    preset: { skipKeywordsSongs: false, skipTrackKeywords: [] },
    player: { songLevel: "hq" },
  }),
}));
vi.mock("@/stores/status", () => ({ useStatusStore: () => mocks.state }));
vi.mock("../plugins/player", () => ({ playerPlugin: mocks.player, onPlayerEvent: vi.fn() }));
vi.mock("./streaming", () => ({ resolveStreamingPlaybackSource: vi.fn() }));

import { trackIdentity } from "@/utils/track/identity";
import { armNativeNextItem } from "./nativeNextItem";
import { beginPlaybackOccurrence, resetPlaybackOccurrence } from "./playbackOccurrence";

const makeTrack = (id: string): Track => ({
  id,
  title: id,
  source: "local",
  path: `/music/${id}.mp3`,
  artists: [{ name: "Artist" }],
  duration: 180_000,
});

describe("Android 原生窗口的重复曲目", () => {
  beforeEach(() => {
    resetPlaybackOccurrence();
    vi.clearAllMocks();
  });

  it("[A,A,B] 整表循环时，尾窗口给两个 A 分配不同位置身份并保留两次出现", async () => {
    const a1 = makeTrack("a");
    const a2 = makeTrack("a");
    const b = makeTrack("b");
    mocks.state.queue = [a1, a2, b];
    mocks.state.playIndex = 0;
    mocks.state.repeatMode = "list";
    mocks.state.shuffleMode = "off";
    mocks.state.fmMode = false;
    mocks.state.trackLoading = false;
    mocks.state.state = "playing";
    beginPlaybackOccurrence(
      "root-token",
      0,
      [a1, a2, b].map((track) => trackIdentity(track)),
    );

    await armNativeNextItem();

    expect(mocks.player.setNextItems).toHaveBeenCalledOnce();
    const options = mocks.player.setNextItems.mock.calls[0][0] as {
      items: Array<{ mediaId: string; trackId: string; queueIndex: number }>;
      loop: boolean;
    };
    expect(options.loop).toBe(true);
    expect(options.items.map((item) => item.queueIndex)).toEqual([1, 2, 0]);
    expect(options.items.map((item) => item.trackId)).toEqual(["a", "b", "a"]);
    expect(new Set(options.items.map((item) => item.mediaId)).size).toBe(3);
    expect(options.items[2].mediaId).toBe("root-token");

    // 重复调用同一窗口不应反复重建原生队列
    await armNativeNextItem();
    expect(mocks.player.setNextItems).toHaveBeenCalledOnce();
  });

  it("旧窗口的 setNextItems 迟到失败，不清空新窗口的预置记录", async () => {
    const a = makeTrack("a");
    const b = makeTrack("b");
    const c = makeTrack("c");
    const d = makeTrack("d");
    mocks.state.queue = [a, b, c];
    mocks.state.playIndex = 0;
    mocks.state.repeatMode = "list";
    mocks.state.shuffleMode = "off";
    mocks.state.fmMode = false;
    mocks.state.trackLoading = false;
    mocks.state.state = "playing";
    beginPlaybackOccurrence(
      "root-token",
      0,
      [a, b, c].map((track) => trackIdentity(track)),
    );

    let rejectOlder: ((error: Error) => void) | undefined;
    const olderCall = new Promise<never>((_, reject) => {
      rejectOlder = reject;
    });
    let calls = 0;
    mocks.player.setNextItems.mockImplementation((options) => {
      calls += 1;
      if (calls === 1) return olderCall;
      return Promise.resolve({
        entries: options.items.map((item) => ({
          mediaId: item.mediaId,
          lyricKey: item.lyricKey,
        })),
      });
    });

    const older = armNativeNextItem();
    await vi.waitFor(() => expect(mocks.player.setNextItems).toHaveBeenCalledTimes(1));
    mocks.state.queue = [a, b, c, d];
    const newer = armNativeNextItem();
    await newer;
    expect(mocks.player.setNextItems).toHaveBeenCalledTimes(2);

    rejectOlder?.(new Error("旧窗口失败"));
    await expect(older).resolves.toBeUndefined();
    await armNativeNextItem();
    expect(mocks.player.setNextItems).toHaveBeenCalledTimes(2);
    expect(mocks.player.clearNextItem).not.toHaveBeenCalled();
  });
});
