import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import piniaPersistedstate from "pinia-plugin-persistedstate";
import { createApp } from "vue";
import type { PlatformProfile } from "@shared/types/platform";

vi.mock("@/stores/user", () => ({
  useUserStore: () => ({ profile: null }),
}));

import { useDataStore } from "./data";

const neteaseProfile: PlatformProfile = {
  userId: "ne-42",
  nickname: "网易云用户",
  avatarUrl: "https://example.com/ne.jpg",
  isVip: true,
};

const retiredProfile: PlatformProfile = {
  userId: "42",
  nickname: "旧平台账号",
  avatarUrl: "https://example.com/old.jpg",
  isVip: false,
};

describe("网易云账号资料状态", () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("只接受网易云资料写入与清理，非网易云写入直接忽略", () => {
    const store = useDataStore();

    store.setPlatformProfile("netease", neteaseProfile);
    expect(store.getPlatformProfile("netease")).toEqual(neteaseProfile);
    expect(store.platformProfiles).toEqual({ netease: neteaseProfile });

    for (const platform of ["qqmusic", "kugou", "kuwo", "migu"] as const) {
      store.setPlatformProfile(platform, retiredProfile);
      expect(store.getPlatformProfile(platform)).toBeNull();
      expect(store.platformProfiles[platform]).toBeUndefined();
    }
    expect(store.platformProfiles).toEqual({ netease: neteaseProfile });

    store.clearPlatformProfile("qqmusic");
    expect(store.platformProfiles).toEqual({ netease: neteaseProfile });

    store.clearPlatformProfile("netease");
    expect(store.getPlatformProfile("netease")).toBeNull();
    expect(store.platformProfiles).toEqual({});
  });

  it("重新水合旧版持久状态时丢弃非网易云账号资料并保留其他数据", async () => {
    localStorage.setItem(
      "data",
      JSON.stringify({
        searchHistory: ["旧搜索词"],
        platformProfiles: {
          netease: neteaseProfile,
          qqmusic: retiredProfile,
          kugou: retiredProfile,
          kuwo: retiredProfile,
          migu: retiredProfile,
        },
      }),
    );
    const pinia = createPinia().use(piniaPersistedstate);
    createApp({}).use(pinia);
    setActivePinia(pinia);

    const store = useDataStore();
    await Promise.resolve();

    expect(store.searchHistory).toEqual(["旧搜索词"]);
    expect(store.platformProfiles).toEqual({ netease: neteaseProfile });
    expect(store.getPlatformProfile("netease")).toEqual(neteaseProfile);
    for (const platform of ["qqmusic", "kugou", "kuwo", "migu"] as const) {
      expect(store.getPlatformProfile(platform)).toBeNull();
    }
  });
});
