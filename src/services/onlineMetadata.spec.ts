import { describe, expect, it, vi } from "vitest";
import type { TrackSource } from "@shared/types/player";
import { loadArtist } from "./artistLoader";
import { loadCollection } from "./collection";

const pluginSources: TrackSource[] = ["qqmusic", "kugou", "kuwo", "migu"];

describe("非网易云在线元数据入口", () => {
  it.each(pluginSources)("%s 的专辑与歌单不再直调官方接口并说明暂不支持", async (source) => {
    const onUpdate = vi.fn();
    await expect(loadCollection(source, "album", "legacy-id", { onUpdate })).rejects.toThrow(
      "当前版本暂不支持加载",
    );
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it.each(pluginSources)("%s 的歌手详情不再直调官方接口并说明暂不支持", async (source) => {
    const onUpdate = vi.fn();
    await expect(loadArtist(source, "legacy-id", { onUpdate })).rejects.toThrow(
      "当前版本暂不支持加载",
    );
    expect(onUpdate).not.toHaveBeenCalled();
  });
});
