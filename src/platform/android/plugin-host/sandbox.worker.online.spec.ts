import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SandboxIn, SandboxOut } from "@shared/types/plugin";

type MessageListener = (event: MessageEvent) => void;

let posted: SandboxOut[] = [];
let listener: MessageListener | null = null;

beforeEach(() => {
  vi.resetModules();
  posted = [];
  listener = null;
});

/**
 * 启动一个绑定指定插件身份的 Worker 沙箱
 * @param pluginId - 创建 Worker 时传入的插件身份
 */
const openWorker = async (pluginId: string): Promise<void> => {
  vi.resetModules();
  posted = [];
  listener = null;
  vi.stubGlobal("self", {
    name: encodeURIComponent(pluginId),
    postMessage: (message: SandboxOut): void => {
      posted.push(message);
    },
    addEventListener: (_type: "message", callback: MessageListener): void => {
      listener = callback;
    },
  });
  await import("./sandbox.worker");
  expect(posted[0]).toEqual({ kind: "hostReady" });
};

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * 向沙箱 worker 投递一条宿主指令
 * @param message - 宿主指令
 */
const send = (message: SandboxIn): void => {
  if (!listener) throw new Error("worker message listener not registered");
  listener({ data: message } as MessageEvent);
};

/**
 * 加载一段插件脚本
 * @param pluginId - 插件 id
 * @param source - 脚本源码
 */
const load = (pluginId: string, source: string): void => {
  send({
    kind: "loadPlugin",
    pluginId,
    apiLevel: 1,
    locale: "zh-CN",
    appVersion: "test",
    userSettings: {},
    source,
    scriptInfo: {
      name: "online-test",
      description: "",
      version: "1.0.0",
      author: "",
      homepage: "",
    },
  });
};

/**
 * 等待微任务队列清空，让 ready 消息完成上报
 */
const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

/**
 * 取指定插件的最新消息
 * @param kind - 消息类型
 * @param pluginId - 插件 id
 * @returns 最后一条匹配的消息
 */
const lastOfKind = <K extends SandboxOut["kind"]>(
  kind: K,
  pluginId: string,
): Extract<SandboxOut, { kind: K }> | undefined =>
  posted
    .filter(
      (message) => message.kind === kind && "pluginId" in message && message.pluginId === pluginId,
    )
    .at(-1) as Extract<SandboxOut, { kind: K }> | undefined;

describe("sandbox worker 在线能力声明", () => {
  it("注册时上报规整后的声明，ready 时携带同一份声明", async () => {
    await openWorker("p1");
    load(
      "p1",
      [
        "splayer.register({",
        "  onlineCapabilities: [",
        '    { platform: "qqmusic", features: ["search", "songUrl", "search", "bogus"] },',
        '    { platform: "kugou", features: ["lyrics"] },',
        '    { platform: "kugou", features: ["search", "lyrics"] },',
        '    { platform: "unknown", features: ["search"] },',
        '    { platform: "netease", features: [] },',
        '    { platform: "migu", features: "search" },',
        "    null,",
        "  ],",
        "});",
      ].join("\n"),
    );
    await flush();

    const expected = [
      { platform: "qqmusic", features: ["search", "songUrl"] },
      { platform: "kugou", features: ["lyrics", "search"] },
    ];
    const registered = lastOfKind("registered", "p1");
    expect(registered?.onlineCapabilities).toEqual(expected);
    const ready = lastOfKind("ready", "p1");
    expect(ready?.onlineCapabilities).toEqual(expected);
    expect(posted.findIndex((message) => message.kind === "registered")).toBeLessThan(
      posted.findIndex((message) => message.kind === "ready"),
    );
  });

  it("仅声明在线能力也会触发 registered，未声明时 ready 为空数组", async () => {
    await openWorker("p2");
    load("p2", "splayer.register({});");
    await flush();
    expect(lastOfKind("registered", "p2")).toBeUndefined();
    expect(lastOfKind("ready", "p2")?.onlineCapabilities).toEqual([]);

    await openWorker("p3");
    load(
      "p3",
      'splayer.register({ onlineCapabilities: [{ platform: "netease", features: ["search"] }] });',
    );
    await flush();
    expect(lastOfKind("registered", "p3")?.onlineCapabilities).toEqual([
      { platform: "netease", features: ["search"] },
    ]);
    expect(lastOfKind("ready", "p3")?.onlineCapabilities).toEqual([
      { platform: "netease", features: ["search"] },
    ]);
  });

  it("重复声明整体替换，传空数组即撤回，不传该字段则保留", async () => {
    await openWorker("p4");
    load(
      "p4",
      [
        'splayer.register({ onlineCapabilities: [{ platform: "qqmusic", features: ["search"] }] });',
        'splayer.register({ onlineCapabilities: [{ platform: "kugou", features: ["lyrics"] }] });',
      ].join("\n"),
    );
    await flush();
    expect(lastOfKind("ready", "p4")?.onlineCapabilities).toEqual([
      { platform: "kugou", features: ["lyrics"] },
    ]);
    const registrations = posted.filter(
      (message) => message.kind === "registered" && message.pluginId === "p4",
    );
    expect(registrations).toHaveLength(2);
    expect(registrations[0]).toMatchObject({
      onlineCapabilities: [{ platform: "qqmusic", features: ["search"] }],
    });

    await openWorker("p5");
    load(
      "p5",
      [
        'splayer.register({ onlineCapabilities: [{ platform: "qqmusic", features: ["search"] }] });',
        'splayer.register({ events: ["player:started"] });',
      ].join("\n"),
    );
    await flush();
    expect(lastOfKind("ready", "p5")?.onlineCapabilities).toEqual([
      { platform: "qqmusic", features: ["search"] },
    ]);

    await openWorker("p6");
    load(
      "p6",
      [
        'splayer.register({ onlineCapabilities: [{ platform: "qqmusic", features: ["search"] }] });',
        "splayer.register({ onlineCapabilities: [] });",
      ].join("\n"),
    );
    await flush();
    expect(lastOfKind("ready", "p6")?.onlineCapabilities).toEqual([]);
  });

  it("全部非法声明规整为空数组", async () => {
    await openWorker("p7");
    load(
      "p7",
      'splayer.register({ onlineCapabilities: [{ platform: "bogus", features: ["search"] }, { platform: "qqmusic", features: ["nope"] }] });',
    );
    await flush();
    expect(lastOfKind("registered", "p7")?.onlineCapabilities).toEqual([]);
    expect(lastOfKind("ready", "p7")?.onlineCapabilities).toEqual([]);
  });

  it("重新加载同一插件时清空上一会话的运行时声明", async () => {
    await openWorker("p8");
    load(
      "p8",
      'splayer.register({ onlineCapabilities: [{ platform: "qqmusic", features: ["search"] }] });',
    );
    await flush();
    expect(lastOfKind("ready", "p8")?.onlineCapabilities).toEqual([
      { platform: "qqmusic", features: ["search"] },
    ]);

    load("p8", "splayer.register({});");
    await flush();
    expect(lastOfKind("ready", "p8")?.onlineCapabilities).toEqual([]);
  });

  it("只处理创建时绑定的插件身份，伪造其他插件消息不会执行", async () => {
    await openWorker("bound");
    load(
      "victim",
      'splayer.register({ onlineCapabilities: [{ platform: "qqmusic", features: ["search"] }] });',
    );
    await flush();
    expect(lastOfKind("registered", "victim")).toBeUndefined();
    expect(lastOfKind("ready", "victim")).toBeUndefined();

    load("bound", "splayer.register({});");
    await flush();
    expect(lastOfKind("ready", "bound")).toBeDefined();
  });
});
