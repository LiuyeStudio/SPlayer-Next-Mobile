import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 更新安装链路的清单契约
 *
 * 安装触发在原生层，JS 单测覆盖不了，这里直接把 AndroidManifest.xml
 * 与 FileProvider 路径映射当作契约校验，防止再漏掉包可见性声明
 */

const manifest = readFileSync(
  resolve(process.cwd(), "android/app/src/main/AndroidManifest.xml"),
  "utf-8",
);
const filePaths = readFileSync(
  resolve(process.cwd(), "android/app/src/main/res/xml/file_paths.xml"),
  "utf-8",
);
const pluginSource = readFileSync(
  resolve(
    process.cwd(),
    "android/app/src/main/java/com/splayer/next/plugins/SplayerUpdatePlugin.kt",
  ),
  "utf-8",
);

describe("Android 应用内更新清单契约", () => {
  it("声明了 REQUEST_INSTALL_PACKAGES 权限", () => {
    expect(manifest).toContain("android.permission.REQUEST_INSTALL_PACKAGES");
  });

  it("为安装包 MIME 声明了 queries 包可见性", () => {
    const queries = /<queries>([\s\S]*?)<\/queries>/.exec(manifest)?.[1] ?? "";
    expect(queries).toContain("application/vnd.android.package-archive");
    expect(/<intent>[\s\S]*?VIEW[\s\S]*?package-archive[\s\S]*?<\/intent>/.test(queries)).toBe(
      true,
    );
  });

  it("FileProvider 覆盖 filesDir 根目录且 authorities 与插件一致", () => {
    expect(manifest).toContain('android:authorities="${applicationId}.fileprovider"');
    expect(filePaths).toContain("<files-path");
    expect(pluginSource).toContain("context.packageName}.fileprovider");
    expect(pluginSource).toContain("ACTION_MANAGE_UNKNOWN_APP_SOURCES");
  });
});
