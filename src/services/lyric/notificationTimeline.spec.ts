import { describe, expect, it } from "vitest";
import type { LyricLine } from "lyric-kit";
import {
  buildNotificationLyricMarks,
  notificationLineText,
  shouldKeepPrefetchedTimeline,
} from "./notificationTimeline";

/** 构造测试用歌词行 */
const lineOf = (partial: Partial<LyricLine>): LyricLine =>
  ({
    words: [],
    translatedLyric: "",
    romanLyric: "",
    startTime: 0,
    endTime: 0,
    ...partial,
  }) as LyricLine;

describe("通知栏歌词时间轴文本", () => {
  it("逐字行按字拼接并去除首尾空白", () => {
    const line = lineOf({
      words: [
        { word: " 故", startTime: 0, endTime: 10 },
        { word: "事 ", startTime: 10, endTime: 20 },
      ] as LyricLine["words"],
    });
    expect(notificationLineText(line)).toBe("故事");
  });

  it("没有逐字文本时回退到翻译", () => {
    const line = lineOf({ translatedLyric: " story " });
    expect(notificationLineText(line)).toBe("story");
  });

  it("超长文本截到 40 字符，与旧通道一致", () => {
    const line = lineOf({
      words: [{ word: "字".repeat(50), startTime: 0, endTime: 10 }] as LyricLine["words"],
    });
    expect(notificationLineText(line)).toBe("字".repeat(40));
  });

  it("时间轴保留起止时间、文本与背景标记", () => {
    const marks = buildNotificationLyricMarks([
      lineOf({
        words: [{ word: "第一句", startTime: 1000, endTime: 2000 }] as LyricLine["words"],
        startTime: 1000,
        endTime: 2000,
      }),
      lineOf({ startTime: 2000, endTime: 3000, isBG: true } as Partial<LyricLine>),
    ]);
    expect(marks).toEqual([
      { startTime: 1000, endTime: 2000, text: "第一句", isBackground: false },
      { startTime: 2000, endTime: 3000, text: "···", isBackground: true },
    ]);
  });

  it("空行返回空串", () => {
    expect(notificationLineText(undefined)).toBe("");
    expect(notificationLineText(lineOf({}))).toBe("");
  });

  it("歌词加载中不下发空时间轴，避免覆盖预置歌词", () => {
    expect(shouldKeepPrefetchedTimeline(true, true, 0)).toBe(true);
    expect(shouldKeepPrefetchedTimeline(true, false, 0)).toBe(false);
    expect(shouldKeepPrefetchedTimeline(true, true, 3)).toBe(false);
    expect(shouldKeepPrefetchedTimeline(false, true, 0)).toBe(false);
  });
});
