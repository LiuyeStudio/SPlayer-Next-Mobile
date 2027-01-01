package com.splayer.next.plugins

import android.content.Context
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 进程存活哨兵
 *
 * OEM 的清理器不走系统 kill 记录，用户在真机上也没有 adb 与日志导出入口，
 * 因此每次进程启动都落一份标记，服务正常销毁时清掉，下次启动读到残留标记就能判定上轮是被系统回收
 */
object ProcessGuard {
    /** 标记所在的 SharedPreferences 文件 */
    private const val PREFS_NAME = "splayer_keepalive"

    /** 最近一次进程启动时间 */
    private const val KEY_START_AT = "lastStartAt"

    /** 上一轮是否正常退出 */
    private const val KEY_CLEAN = "cleanExit"

    /** 外部存储上的日志文件名 */
    private const val LOG_FILE = "keepalive.log"

    /** 日志标签 */
    private const val TAG = "SplayerKeepalive"

    /** 崩溃处理器是否已安装，进程里只装一次 */
    @Volatile
    private var crashGuardInstalled = false

    /**
     * 进程启动时落标记，并把上一轮的退出方式写进日志
     * @param context - 任意应用上下文
     */
    fun onProcessStart(context: Context) {
        install(context)
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val lastStart = prefs.getLong(KEY_START_AT, 0L)
        val clean = prefs.getBoolean(KEY_CLEAN, true)
        val now = System.currentTimeMillis()
        if (lastStart > 0L) {
            note(
                context,
                if (clean) "进程正常退出：上次启动 ${format(lastStart)}"
                else "进程异常终止（疑似被系统回收）：上次启动 ${format(lastStart)}",
            )
        }
        prefs.edit().putLong(KEY_START_AT, now).putBoolean(KEY_CLEAN, false).apply()
        note(context, "进程启动 ${format(now)}")
    }

    /**
     * 安装崩溃兜底记录
     *
     * 真机上用户拿不到 adb，未捕获异常抛出后进程随即退出，现场信息就丢了；
     * 在默认处理器之前把完整异常栈写进 logcat 与 keepalive.log，
     * 随后仍交给系统默认处理器按原样崩溃，行为不变只是多留一份现场
     * @param context - 任意应用上下文
     */
    @JvmStatic
    fun install(context: Context) {
        if (crashGuardInstalled) return
        crashGuardInstalled = true
        val appContext = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            Log.e(TAG, "未捕获异常 thread=${thread.name}", error)
            note(appContext, "未捕获异常 thread=${thread.name}\n${Log.getStackTraceString(error)}")
            previous?.uncaughtException(thread, error)
        }
    }

    /**
     * 服务正常销毁时清标记
     * @param context - 任意应用上下文
     */
    fun onCleanExit(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putBoolean(KEY_CLEAN, true)
            .apply()
        note(context, "服务正常销毁 ${format(System.currentTimeMillis())}")
    }

    /**
     * 追加一条存活日志，同时写 logcat 与外部目录文件
     * @param context - 任意应用上下文
     * @param line - 日志内容
     */
    @JvmStatic
    fun note(context: Context, line: String) {
        Log.w(TAG, line)
        runCatching {
            val dir = context.getExternalFilesDir(null) ?: context.filesDir
            File(dir, LOG_FILE).appendText("${format(System.currentTimeMillis())} $line\n")
        }
    }

    /**
     * 把时间戳格式化成可读文本
     * @param at - 毫秒时间戳
     * @returns 形如 2026-12-12 08:00:00 的文本
     */
    private fun format(at: Long): String =
        SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA).format(Date(at))
}
