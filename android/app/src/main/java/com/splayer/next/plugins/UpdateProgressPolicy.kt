package com.splayer.next.plugins

/**
 * 下载进度的纯计算策略：百分比换算与发布节流，便于 JVM 单测覆盖
 */
internal object UpdateProgressPolicy {
    /** 两次进度发布之间的最小间隔，避免快网速时刷爆通知与桥接 */
    private const val PUBLISH_INTERVAL_MS = 100L

    /**
     * 已下载字节换算成百分比
     * @param bytes - 已下载字节数
     * @param total - 总字节数，优先用发布附件大小，未知时给 0 或负数
     * @returns 0-99 的百分比，总量未知时为 -1 表示不确定进度
     */
    fun percentOf(bytes: Long, total: Long): Int {
        if (total <= 0L) return -1
        return ((bytes * 100L) / total).toInt().coerceIn(0, 99)
    }

    /**
     * 判断本次进度是否需要发布
     * @param percent - 当前百分比，总量未知时为 -1
     * @param lastPercent - 上次发布的百分比，尚未发布过为 -1
     * @param elapsedMs - 距上次发布经过的毫秒数
     * @returns 首次发布、百分比变化且超过最小间隔、或临近完成时为 true
     */
    fun shouldPublish(percent: Int, lastPercent: Int, elapsedMs: Long): Boolean {
        if (lastPercent < 0) return true
        if (percent <= lastPercent) return false
        return elapsedMs >= PUBLISH_INTERVAL_MS || percent >= 99
    }
}
