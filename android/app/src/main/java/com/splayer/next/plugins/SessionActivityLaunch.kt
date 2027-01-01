package com.splayer.next.plugins

import android.content.Intent

/**
 * 媒体通知点击拉起主界面的启动意图
 *
 * getLaunchIntentForPackage 自带的 flags 只有 NEW_TASK，息屏时应用在后台、任务仍存在，
 * 用这份 LAUNCHER 意图点击通知会把启动交给系统按「重开任务」裁决而不是回到既有实例；
 * 与更新通知的 openAppIntent 保持同一套 NEW_TASK|SINGLE_TOP|CLEAR_TOP，
 * 已有 MainActivity 实例时直接走 onNewIntent 回到前台
 */
internal object SessionActivityLaunch {
    /** 通知点击拉起主界面统一使用的启动 flags */
    @JvmStatic
    val LAUNCH_FLAGS =
        Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP

    /**
     * 在 getLaunchIntentForPackage 的结果上补齐通知点击所需的 flags
     * @param launch - 包管理器给出的启动意图
     * @returns 补齐 flags 后的同一意图
     */
    @JvmStatic
    fun applyFlags(launch: Intent): Intent {
        launch.addFlags(LAUNCH_FLAGS)
        return launch
    }

    /**
     * 在应用内更新通知点击的显式意图上补齐同一套 flags
     *
     * 通知点击由系统进程发起，任务不存在时没有 NEW_TASK 无法落回本应用任务；
     * SINGLE_TOP 与 CLEAR_TOP 则让已存在的 MainActivity 实例走 onNewIntent 回到前台
     * @param intent - 指向 MainActivity 的显式意图
     * @returns 补齐 flags 后的同一意图
     */
    @JvmStatic
    fun applyUpdateOpen(intent: Intent): Intent {
        intent.addFlags(LAUNCH_FLAGS)
        return intent
    }
}
