package com.splayer.next.plugins

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 音频焦点策略的纯逻辑单测
 */
class AudioFocusPolicyTest {
    /** 默认开启时，焦点丢失暂停后归还只续播一次 */
    @Test
    fun defaultPolicyPausesAndResumesOnceOnFocusGain() {
        val policy = AudioFocusPolicy()
        assertTrue(policy.enabled)

        policy.onPlay()
        assertTrue(policy.onFocusLoss())
        assertTrue(policy.onFocusGain())
        assertFalse(policy.onFocusGain())
    }

    /** 用户暂停或停止后，即使此前因焦点中断也不再自动续播 */
    @Test
    fun manualPauseOrStopClearsResumeIntent() {
        val paused = AudioFocusPolicy()
        paused.onPlay()
        assertTrue(paused.onFocusLoss())
        paused.resetIntent()

        assertFalse(paused.onFocusGain())
        assertFalse(paused.shouldResumeAfterDisable())
    }

    /** 焦点暂停期间不改变播放意愿，用户恢复后仍等待焦点归还 */
    @Test
    fun userResumeDuringInterruptionWaitsForFocusGain() {
        val policy = AudioFocusPolicy()
        policy.onPlay()
        assertTrue(policy.onFocusLoss())

        policy.onPlayWhenReadyChanged(true)
        assertTrue(policy.shouldResumeAfterDisable())
        assertTrue(policy.onFocusGain())
    }

    /** 焦点抢占触发的异步暂停不改变续播意愿，也不放弃当前焦点请求 */
    @Test
    fun focusInducedPauseKeepsResumeIntentAndRequest() {
        val policy = AudioFocusPolicy()
        policy.onPlay()
        val token = policy.beginRequest()
        assertTrue(policy.onFocusLoss())

        policy.onPlayWhenReadyChanged(false)
        assertTrue(policy.interrupted)
        assertTrue(policy.shouldResumeAfterDisable())
        assertTrue(policy.isCurrentRequest(token))
        assertTrue(policy.onFocusGain())
        assertFalse(policy.interrupted)
    }

    /** 焦点中断期间显式载入暂停曲目后，焦点归还不能自行播放新曲 */
    @Test
    fun nonAutoplayLoadDuringInterruptionClearsResumeIntent() {
        val policy = AudioFocusPolicy()
        policy.onPlay()
        assertTrue(policy.onFocusLoss())
        policy.onPlayWhenReadyChanged(false)
        policy.resetIntent()

        assertFalse(policy.interrupted)
        assertFalse(policy.shouldResumeAfterDisable())
        assertFalse(policy.onFocusGain())
    }

    /** 焦点被长期占用时，用户显式播放按 last-wins 清除中断并允许重新申请焦点 */
    @Test
    fun explicitPlayDuringInterruptionClearsInterruptionForRerequest() {
        val policy = AudioFocusPolicy()
        policy.onPlay()
        assertTrue(policy.onFocusLoss())
        assertTrue(policy.interrupted)

        policy.onExplicitPlay()
        assertFalse(policy.interrupted)
        assertTrue(policy.wantsPlay)
        // 中断已清，此后焦点归还属于常规续播路径，不会再触发自动续播
        assertFalse(policy.onFocusGain())
    }

    /** 关闭开关后不接受焦点中断或归还，并清除已有的暂停状态 */
    @Test
    fun disabledPolicyIgnoresFocusChanges() {
        val policy = AudioFocusPolicy()
        policy.onPlay()
        assertTrue(policy.onFocusLoss())

        assertTrue(policy.setEnabled(false))
        assertFalse(policy.setEnabled(false))
        assertFalse(policy.shouldResumeAfterDisable())
        assertFalse(policy.onFocusLoss())
        assertFalse(policy.onFocusGain())
    }

    /** 通过桥接先关闭再启动播放服务时，不申请焦点也不接受中断 */
    @Test
    fun initialDisabledPolicyStaysPassiveEvenWhenStarted() {
        val policy = AudioFocusPolicy(initialEnabled = false)
        policy.onPlay()
        assertFalse(policy.onFocusLoss())
        assertFalse(policy.onFocusGain())
    }

    /** 关闭前仅因焦点暂停且用户仍想播放，才允许关闭时直接恢复 */
    @Test
    fun disableResumesOnlyWhenInterruptedAndStillWantedPlay() {
        val interrupted = AudioFocusPolicy()
        interrupted.onPlay()
        assertTrue(interrupted.onFocusLoss())
        assertTrue(interrupted.shouldResumeAfterDisable())

        val playing = AudioFocusPolicy()
        playing.onPlay()
        assertFalse(playing.shouldResumeAfterDisable())
        val paused = AudioFocusPolicy()
        paused.onPlay()
        paused.onPlayWhenReadyChanged(false)
        assertFalse(paused.shouldResumeAfterDisable())
    }

    /** 既有请求在重新申请后失效，关闭后再次开启也不能唤醒旧回调 */
    @Test
    fun abandonedRequestTokensStayObsoleteAcrossReenable() {
        val policy = AudioFocusPolicy()
        policy.onPlay()
        val oldToken = policy.beginRequest()
        assertTrue(policy.isCurrentRequest(oldToken))

        policy.invalidateRequests()
        assertFalse(policy.isCurrentRequest(oldToken))
        policy.setEnabled(false)
        policy.setEnabled(true)
        val newToken = policy.beginRequest()
        assertFalse(policy.isCurrentRequest(oldToken))
        assertTrue(policy.isCurrentRequest(newToken))
        assertTrue(policy.onFocusLoss())
        assertTrue(policy.onFocusGain())
        assertFalse(policy.onFocusGain())
    }
}
