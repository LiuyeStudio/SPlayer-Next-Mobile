import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  convertFileSrc: vi.fn((path: string) => `http://_capacitor_file_${path}`),
  request: vi.fn(),
  remove: vi.fn(async () => undefined),
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { convertFileSrc: mocks.convertFileSrc } }));
vi.mock("../../plugins/http", () => ({ httpPlugin: { request: mocks.request } }));
vi.mock("../../plugins/store", () => ({ storePlugin: { remove: mocks.remove } }));

import { hydrateStreamingCovers, resolveStreamingCover } from "./covers";

beforeEach(() => {
  mocks.request.mockImplementation(async (options: { saveTo: { filename: string } }) => ({
    savedPath: `/cache/${options.saveTo.filename}.jpg`,
  }));
});

describe("Android 流媒体封面缓存", () => {
  it("启动时连续补齐多个列表后，返回的本地封面仍未被淘汰", async () => {
    const makeItems = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        cover: `https://music.test/${prefix}/${index}.jpg`,
      }));
    const resolve = (source: string) =>
      resolveStreamingCover(source, async () => `https://music.test/remote?${source}`);

    const songs = await hydrateStreamingCovers(makeItems("song", 300), resolve);
    const albums = await hydrateStreamingCovers(makeItems("album", 300), resolve);
    const playlists = await hydrateStreamingCovers(makeItems("playlist", 300), resolve);
    const artists = await hydrateStreamingCovers(makeItems("artist", 60), resolve, 60);

    expect(songs.every((item) => item.cover?.startsWith("http://_capacitor_file_"))).toBe(true);
    expect(albums.every((item) => item.cover?.startsWith("http://_capacitor_file_"))).toBe(true);
    expect(playlists.every((item) => item.cover?.startsWith("http://_capacitor_file_"))).toBe(true);
    expect(artists.every((item) => item.cover?.startsWith("http://_capacitor_file_"))).toBe(true);
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
