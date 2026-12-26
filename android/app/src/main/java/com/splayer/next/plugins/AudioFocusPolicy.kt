package com.splayer.next.plugins

/**
 * 音频焦点状态机
 *
 * 只维护播放意愿、焦点中断与请求代次，播放器的暂停和续播由播放服务执行
 * @param initialEnabled - 初始是否启用音频焦点接管
 */
internal class AudioFocusPolicy(initialEnabled: Boolean = true) {
    /** 是否启用音频焦点接管 */
    var enabled: Boolean = initialEnabled
        private set

    /** 用户是否仍希望播放，焦点中断不改变它 */
    var wantsPlay: Boolean = false
        private set

    /** 是否因焦点丢失而暂停 */
    var interrupted: Boolean = false
        private set

    /** 请求代次，申请或放弃焦点时递增，用于识别迟到的系统回调 */
    private var requestGeneration: Long = 0L

    /**
     * 切换音频焦点接管
     * @param enabled - 目标开关状态
     * @returns 状态是否发生变化
     */
    fun setEnabled(enabled: Boolean): Boolean {
        if (this.enabled == enabled) return false
        this.enabled = enabled
        if (!enabled) interrupted = false
        return true
    }

    /** 用户发起播放 */
    fun onPlay() {
        wantsPlay = true
    }

    /**
     * 用户显式发起播放或载入
     *
     * 焦点被其他应用长期占用不归还时，按 Android last-wins 语义显式重新申请通常能拿到焦点，
     * 显式操作必须清掉中断标记，否则 requestAudioFocus 直接短路，用户按播放毫无反应
     */
    fun onExplicitPlay() {
        wantsPlay = true
        interrupted = false
    }

    /** 用户主动暂停或停止，清掉续播意愿与焦点中断状态 */
    fun resetIntent() {
        wantsPlay = false
        interrupted = false
    }

    /**
     * 记录非焦点处理引起的播放意愿变化
     * @param playWhenReady - 播放器目标播放状态
     */
    fun onPlayWhenReadyChanged(playWhenReady: Boolean) {
        // 焦点抢占触发的暂停属于同一次中断，不能清掉用户仍想播放的意愿
        if (!playWhenReady && interrupted) return
        wantsPlay = playWhenReady
        if (!playWhenReady) interrupted = false
    }

    /**
     * 判断关闭开关时是否需要恢复被焦点中断的播放
     * @returns 仍想播放且确实处于焦点中断时为 true
     */
    fun shouldResumeAfterDisable(): Boolean = interrupted && wantsPlay

    /**
     * 处理焦点丢失
     * @returns 是否接受这次中断并应暂停播放
     */
    fun onFocusLoss(): Boolean {
        if (!enabled) return false
        interrupted = true
        return true
    }

    /**
     * 处理焦点归还
     * @returns 是否应自动续播
     */
    fun onFocusGain(): Boolean {
        if (!enabled) return false
        val resume = interrupted && wantsPlay
        interrupted = false
        return resume
    }

    /**
     * 生成本次焦点请求的代次
     * @returns 请求代次
     */
    fun beginRequest(): Long {
        requestGeneration += 1
        return requestGeneration
    }

    /** 作废当前及此前所有请求，使迟到的系统回调失效 */
    fun invalidateRequests() {
        requestGeneration += 1
    }

    /**
     * 判断焦点回调是否仍属于有效请求
     * @param token - 监听器创建时捕获的请求代次
     * @returns 启用且代次未过期时为 true
     */
    fun isCurrentRequest(token: Long): Boolean = enabled && token == requestGeneration
}
