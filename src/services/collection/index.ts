import type { TrackSource } from "@shared/types/player";
import type { CollectionType } from "@/types/collection";
import { isPlatform } from "@shared/types/platform";
import { PLUGIN_PLATFORM_LABEL } from "@/platform/android/online/plugin/types";
import { loadLocalCollection } from "./local";
import { loadNeteaseCollection } from "./netease";
import { loadStreamingCollection } from "./streaming";
import type { LoadCollectionOptions } from "./types";

export const loadCollection = async (
  source: TrackSource,
  type: CollectionType,
  id: string,
  options: LoadCollectionOptions,
): Promise<void> => {
  if (source === "local") return loadLocalCollection(type, id, options);
  if (source === "streaming") return loadStreamingCollection(type, id, options);
  if (source === "netease") return loadNeteaseCollection(type, id, options);
  if (isPlatform(source)) {
    throw new Error(`当前版本暂不支持加载${PLUGIN_PLATFORM_LABEL[source]}的专辑与歌单`);
  }
  options.onUpdate(null);
};
