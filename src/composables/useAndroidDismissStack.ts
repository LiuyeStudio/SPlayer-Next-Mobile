/** 注册到返回键浮层栈的关闭回调 */
type AndroidDismissFn = () => void;

/** 自定义抽屉弹层的关闭回调栈，后开先关 */
const dismissStack: AndroidDismissFn[] = [];

/**
 * 注册一个由 Android 返回键负责收起的自定义抽屉
 * reka-ui 弹层靠角色选择器加合成 Escape 收起，QueuePanel 与「更多」弹层等
 * 自绘抽屉没有对应角色，需要在打开期间自行注册到该栈
 * @param close - 收起该抽屉的回调
 * @returns 注销函数，抽屉关闭时调用
 */
export const registerAndroidDismiss = (close: AndroidDismissFn): (() => void) => {
  dismissStack.push(close);
  return () => {
    const index = dismissStack.indexOf(close);
    if (index >= 0) dismissStack.splice(index, 1);
  };
};

/**
 * 收起最后打开的自定义抽屉
 * @returns 是否命中了打开中的抽屉
 */
export const closeTopmostAndroidDismiss = (): boolean => {
  const close = dismissStack[dismissStack.length - 1];
  if (!close) return false;
  close();
  return true;
};
