package com.splayer.next.plugins

import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 媒体通知 sessionActivity 启动 flags 的单测
 */
class SessionActivityLaunchTest {
    /** flags 必须同时带 NEW_TASK、SINGLE_TOP 与 CLEAR_TOP，息屏后台点击通知才能回到既有实例 */
    @Test
    fun launchFlagsContainNewTaskSingleTopAndClearTop() {
        val expected = Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_SINGLE_TOP or
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        assertEquals(expected, SessionActivityLaunch.LAUNCH_FLAGS)
    }

    /** 三个 flags 是按位或的组合，缺一个都会让通知点击的启动路径与既有实例脱节 */
    @Test
    fun launchFlagsAreBitwiseUnionOfRequiredFlags() {
        var combined = 0
        combined = combined or Intent.FLAG_ACTIVITY_NEW_TASK
        combined = combined or Intent.FLAG_ACTIVITY_SINGLE_TOP
        combined = combined or Intent.FLAG_ACTIVITY_CLEAR_TOP
        assertEquals(combined, SessionActivityLaunch.LAUNCH_FLAGS)
    }
}
