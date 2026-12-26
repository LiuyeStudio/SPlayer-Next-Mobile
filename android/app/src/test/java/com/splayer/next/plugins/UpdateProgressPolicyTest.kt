package com.splayer.next.plugins

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 下载进度计算策略的 JVM 单测
 */
class UpdateProgressPolicyTest {
    /** 字节换算按整数百分比截断，总量未知时返回 -1 */
    @Test
    fun percentOfCoversBoundaries() {
        assertEquals(0, UpdateProgressPolicy.percentOf(0L, 4_416_110L))
        assertEquals(50, UpdateProgressPolicy.percentOf(2_208_055L, 4_416_110L))
        assertEquals(99, UpdateProgressPolicy.percentOf(4_416_110L, 4_416_110L))
        assertEquals(-1, UpdateProgressPolicy.percentOf(1024L, 0L))
        assertEquals(-1, UpdateProgressPolicy.percentOf(1024L, -1L))
    }

    /** 节流：首次必发、百分比没变不发、间隔不足不发、临近完成放行 */
    @Test
    fun shouldPublishThrottlesByPercentAndTime() {
        assertTrue(UpdateProgressPolicy.shouldPublish(0, -1, 0L))
        assertFalse(UpdateProgressPolicy.shouldPublish(1, 1, Long.MAX_VALUE))
        assertFalse(UpdateProgressPolicy.shouldPublish(2, 5, 1000L))
        assertFalse(UpdateProgressPolicy.shouldPublish(1, 0, 50L))
        assertTrue(UpdateProgressPolicy.shouldPublish(1, 0, 100L))
        assertTrue(UpdateProgressPolicy.shouldPublish(99, 98, 0L))
        assertTrue(UpdateProgressPolicy.shouldPublish(-1, -1, Long.MAX_VALUE))
        assertTrue(UpdateProgressPolicy.shouldPublish(0, -1, Long.MAX_VALUE))
    }
}
