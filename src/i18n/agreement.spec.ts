import { describe, expect, it } from "vitest";
import { CURRENT_AGREEMENT_VERSION } from "@shared/constants/agreement";
import enUS from "./locales/en-US.json";
import jaJP from "./locales/ja-JP.json";
import zhCN from "./locales/zh-CN.json";
import zhTW from "./locales/zh-TW.json";

const agreements = { "zh-CN": zhCN, "zh-TW": zhTW, "en-US": enUS, "ja-JP": jaJP };

describe("服务协议中的第三方插件与音源责任条款", () => {
  it("四个语言版本均包含用户自主增设及版权责任独立的条款", () => {
    for (const agreement of Object.values(agreements)) {
      const text = agreement.agreement.tos.blocks
        .flatMap((block) => [block.heading, ...block.body])
        .join("\n");

      expect(text).toMatch(/插件|外掛|plugin|プラグイン/);
      expect(text).toMatch(/音源|audio source|音源/);
      expect(text).toMatch(/著作权|著作權|copyright|著作権/);
      expect(text).toMatch(
        /用户独立承担|使用者獨立承擔|borne solely by the user|ユーザーが単独で責任/,
      );
      expect(text).toMatch(
        /与本应用开发者无关|與本應用程式開發者無關|unrelated to the developer|開発者とは無関係/,
      );
    }
  });

  it("协议版本递增后所有语言均标记为 1.1", () => {
    expect(CURRENT_AGREEMENT_VERSION).toBeGreaterThan(3);
    for (const agreement of Object.values(agreements)) {
      expect(agreement.agreement.meta).toMatch(/1\.1/);
      expect(agreement.agreement.meta).toMatch(/2026/);
    }
  });
});
