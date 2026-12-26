import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import zhCN from "@/i18n/locales/zh-CN.json";
import type { CoverItem } from "@/types/artist";

const mocks = vi.hoisted(() => ({
  greeting: "下午好",
  recommendItems: [{ id: "p1", title: "晨间歌单", cover: "", trackCount: 0 }] as CoverItem[],
  radarItems: [{ id: "r1", title: "私人雷达", cover: "", trackCount: 0 }] as CoverItem[],
  artistItems: [{ id: "a1", title: "测试歌手", cover: "", trackCount: 0 }] as CoverItem[],
  albumItems: [{ id: "b1", title: "测试新碟", cover: "", trackCount: 0 }] as CoverItem[],
}));

vi.mock("@/composables/useFloatingPlayerBar", () => ({
  useFloatingPlayerBar: () => ({ isFloatingBar: false }),
}));
vi.mock("@/composables/home/useHomeHeader", async () => {
  const { ref } = await import("vue");
  return {
    useHomeHeader: () => ({
      greetingTitle: ref(mocks.greeting),
      greetingSub: ref("今天想听点什么"),
      headerStats: ref([]),
      load: vi.fn(),
    }),
  };
});
vi.mock("@/composables/home/useDailyRecommend", async () => {
  const { ref } = await import("vue");
  return {
    useDailyRecommend: () => ({
      hero: ref(null),
      loading: ref(false),
      previewTracks: ref([]),
      playAll: vi.fn(),
      addToQueue: vi.fn(),
      load: vi.fn(),
    }),
  };
});
vi.mock("@/composables/home/useQuickActions", async () => {
  const { markRaw, ref } = await import("vue");
  return {
    useQuickActions: () => ({
      quickActions: ref([
        {
          title: "每日推荐",
          desc: "每天为你挑选的歌曲",
          icon: markRaw({ template: "<i />" }),
          run: vi.fn(),
        },
      ]),
    }),
  };
});
vi.mock("@/composables/home/useContinueListening", async () => {
  const { ref } = await import("vue");
  return {
    useContinueListening: () => ({
      items: ref([
        {
          playCount: 12,
          track: {
            id: "t1",
            source: "netease",
            title: "晨光",
            artists: [{ name: "测试歌手" }],
          },
        },
      ]),
      title: ref("继续聆听"),
      subtitle: ref(""),
      load: vi.fn(),
    }),
  };
});
vi.mock("@/composables/home/useHomeDiscover", async () => {
  const { ref } = await import("vue");
  return {
    useHomeDiscover: () => ({
      recommendSource: ref("netease"),
      recommendPlaylists: ref(mocks.recommendItems),
      recommendTitle: ref("公开推荐歌单"),
      recommendSubtitle: ref("来自网易云音乐的公开展示"),
      radarPlaylists: ref(mocks.radarItems),
      artists: ref(mocks.artistItems),
      newAlbums: ref(mocks.albumItems),
      load: vi.fn(),
    }),
  };
});
vi.mock("@/core/player", () => ({ playNow: vi.fn() }));
vi.mock("@/utils/navigate", () => ({
  navigateToPlaylist: vi.fn(),
  navigateToArtist: vi.fn(),
  navigateToAlbum: vi.fn(),
}));
vi.mock("@shared/utils/track", () => ({ resolveTrackCover: () => "" }));

import Home from "@/pages/Home.vue";

const SCardStub = { template: "<div class='s-card'><slot /></div>" };
const SButtonStub = { template: "<button type='button'><slot /></button>" };
const STagStub = { template: "<span><slot /></span>" };
const CoverListStub = {
  props: { items: { type: Array, default: () => [] } },
  template: "<div data-testid='cover-list'>{{ items.length }}</div>",
};
const QuickActionRowStub = {
  props: { actions: { type: Array, default: () => [] } },
  template: "<nav><button v-for='action in actions'>{{ action.title }}</button></nav>",
};
const SectionHeaderStub = {
  props: { title: String, subtitle: { type: String, default: "" } },
  template: "<div>{{ title }} {{ subtitle }}</div>",
};
const CoverRailStub = {
  props: {
    title: String,
    items: { type: Array, default: () => [] },
    loading: { type: Boolean, default: false },
  },
  template:
    "<section v-if='!loading && items.length > 0' data-testid='cover-rail'>{{ title }}</section>",
};

/** 挂载首页，仅保留承载真实内容的轻量展示组件 */
const mountHome = () =>
  mount(Home, {
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: "zh-CN",
          messages: { "zh-CN": zhCN },
        }),
      ],
      stubs: {
        SCard: SCardStub,
        SButton: SButtonStub,
        STag: STagStub,
        SImg: true,
        CoverList: CoverListStub,
        HeroCards: true,
        HomeSkeleton: true,
        QuickActionRow: QuickActionRowStub,
        SectionHeader: SectionHeaderStub,
        CoverRail: CoverRailStub,
        IconLucidePlay: true,
        IconLucideListPlus: true,
        IconLucideHeadphones: true,
        IconLucideDices: true,
      },
    },
  });

const oldNoticeText = [
  "暂未接入首页推荐与私人 FM",
  "暂未接入个性化推荐",
  "当前由网易云音乐兜底",
  "可以使用搜索查找歌曲",
  "登录网易云音乐后可使用推荐与私人 FM",
];

beforeEach(() => {
  mocks.greeting = "下午好";
  (window as unknown as { api: unknown }).api = {
    stats: {
      getStatsSummary: vi.fn().mockResolvedValue({
        todayListenedMs: 0,
        weekListenedMs: 0,
        lastWeekListenedMs: 0,
        totalListenedMs: 0,
        weekPlayCount: 0,
        totalPlayCount: 0,
        weekFavoriteAdds: 0,
        streakDays: 0,
      }),
    },
  };
});

describe("首页正常内容与静默降级", () => {
  it.each(["netease", "qqmusic", "kugou", "kuwo", "migu"] as const)(
    "所选平台为 %s 时保留正常推荐区且不渲染能力提示",
    async (platform) => {
      mocks.greeting = `${platform} 首页`;
      const wrapper = mountHome();
      await flushPromises();

      expect(wrapper.text()).toContain(`${platform} 首页`);
      expect(wrapper.text()).toContain("公开推荐歌单");
      expect(wrapper.text()).toContain("继续聆听");
      expect(wrapper.text()).toContain("每日推荐");
      expect(wrapper.findAll("[data-testid='cover-rail']")).toHaveLength(5);
      for (const text of oldNoticeText) expect(wrapper.text()).not.toContain(text);
      expect(wrapper.find("[role='alert']").exists()).toBe(false);
      wrapper.unmount();
    },
  );

  it("没有推荐数据时静默省略区块，不出现空态警告或登录引导", async () => {
    const original = { ...mocks };
    mocks.recommendItems = [];
    mocks.radarItems = [];
    mocks.artistItems = [];
    mocks.albumItems = [];
    const wrapper = mountHome();
    await flushPromises();

    // 继续聆听 mock 仍有一条数据，仅四个推荐轨被清空
    expect(wrapper.findAll("[data-testid='cover-rail']")).toHaveLength(1);
    expect(wrapper.text()).not.toContain("公开推荐歌单");
    for (const text of oldNoticeText) expect(wrapper.text()).not.toContain(text);
    expect(wrapper.find("[role='alert']").exists()).toBe(false);
    wrapper.unmount();
    Object.assign(mocks, original);
  });
});
