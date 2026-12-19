/**
 * 需要酷我账号能力但当前匿名官方接口未验证的功能
 */

import { PlatformRequestError, type PlatformModule } from "../../http";

/**
 * 用户资料接口，当前官方网页未找到可匿名读取的资料接口
 * @param _params - 未使用
 * @returns 不返回，抛出平台不支持错误
 */
export const kwUserProfile: PlatformModule = async (_params) => {
  throw new PlatformRequestError("酷我官方匿名接口暂不支持用户资料", 501, { code: 501 });
};

/**
 * 用户收藏接口，当前官方网页未找到可匿名读取的收藏接口
 * @param _params - 未使用
 * @returns 不返回，抛出平台不支持错误
 */
export const kwUserLikes: PlatformModule = async (_params) => {
  throw new PlatformRequestError("酷我官方匿名接口暂不支持用户收藏", 501, { code: 501 });
};
