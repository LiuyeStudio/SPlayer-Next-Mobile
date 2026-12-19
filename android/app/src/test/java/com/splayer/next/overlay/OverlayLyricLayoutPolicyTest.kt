package com.splayer.next.overlay

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OverlayLyricLayoutPolicyTest {
    /** 长短句的竖列必须保留同一用户字号 */
    @Test
    fun longAndShortColumnsKeepConfiguredFontSize() {
        val short = OverlayLyricLayoutPolicy.column("短句", 36f)
        val long = OverlayLyricLayoutPolicy.column("长".repeat(200), 36f)

        assertEquals(36f, short.fontSizeSp, 0f)
        assertEquals(36f, long.fontSizeSp, 0f)
        assertEquals(short.fontSizeSp, long.fontSizeSp, 0f)
        assertEquals(2, short.chars.size)
        assertEquals(200, long.chars.size)
    }

    /** 双列中的下一句不能按本列长度另算字号 */
    @Test
    fun nextLineDoesNotShrinkItsOwnFont() {
        val current = OverlayLyricLayoutPolicy.column("长".repeat(120), 32f)
        val next = OverlayLyricLayoutPolicy.column("下一句同样很长".repeat(30), 32f)

        assertEquals(32f, current.fontSizeSp, 0f)
        assertEquals(32f, next.fontSizeSp, 0f)
        assertTrue(next.chars.size > current.chars.size)
    }

    /** 配置的列高优先，未配置时回退到屏幕可见比例 */
    @Test
    fun configuredViewportWinsAndMissingCapUsesScreenFallback() {
        assertEquals(480, OverlayLyricLayoutPolicy.viewportPx(480, 2400))
        assertEquals(2016, OverlayLyricLayoutPolicy.viewportPx(0, 2400))
        assertTrue(OverlayLyricLayoutPolicy.viewportPx(0, 2400) > 0)
        assertEquals(0, OverlayLyricLayoutPolicy.viewportPx(0, 0))
    }

    /** 仅锁定标志变化时走轻量触摸状态更新 */
    @Test
    fun lockedEchoOnlyTouchesWindowFlags() {
        val unlocked = OverlayStyle(fontSize = 34f, vertical = true, maxHeight = 480)
        val locked = unlocked.copy(locked = true)

        assertEquals(OverlayStyleUpdate.TOUCH_ONLY, classifyOverlayStyleUpdate(unlocked, locked))
        assertEquals(OverlayStyleUpdate.TOUCH_ONLY, classifyOverlayStyleUpdate(locked, unlocked))
        assertEquals(OverlayStyleUpdate.NONE, classifyOverlayStyleUpdate(locked, locked.copy()))
    }

    /** 字号或高度等排版字段变化仍须完整重排 */
    @Test
    fun layoutChangesStillRequireFullRedraw() {
        val original = OverlayStyle(fontSize = 34f, vertical = true, maxHeight = 480)

        assertEquals(
            OverlayStyleUpdate.FULL,
            classifyOverlayStyleUpdate(original, original.copy(fontSize = 30f)),
        )
        assertEquals(
            OverlayStyleUpdate.FULL,
            classifyOverlayStyleUpdate(original, original.copy(maxHeight = 720)),
        )
    }
}
