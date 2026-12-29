package com.splayer.next.plugins

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioManager
import android.media.MediaMetadataRetriever
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.media.audiofx.Visualizer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.service.notification.StatusBarNotification
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.BitmapLoader
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.session.CommandButton
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaNotification
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.ListeningExecutorService
import com.google.common.util.concurrent.MoreExecutors
import com.splayer.next.R
import com.splayer.next.RendererKeepAlive
import com.splayer.next.overlay.PlaybackSample
import java.io.File
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject

/**
 * 原生播放事件出口
 *
 * 播放实现在前台服务里，插件只负责把服务的事件转发给 WebView。两者同一进程，
 * 通过这个单例挂载引用，避免为一次事件走 AIDL 或广播
 */
/** 原生当前媒体项的身份，供后台浮窗与通知预取对齐歌词归属 */
internal data class PlaybackItemSnapshot(
    val itemKey: String,
    val trackId: String,
)

internal object SplayerPlayerBridge {
    /** 事件接收方，由插件在加载时注册 */
    interface Sink {
        /**
         * 推送一条原生事件
         * @param event - 事件名，与渲染层 `plugins/player.ts` 中的事件名一致
         * @param payload - 事件负载
         */
        fun emit(event: String, payload: JSObject)
    }

    /** 当前插件的事件接收方，未注册时事件直接丢弃 */
    @Volatile
    var sink: Sink? = null

    /** 当前播放服务实例，未启动时为 null */
    @Volatile
    var service: SplayerPlaybackService? = null

    /** 浮窗的媒体项归属监听，后台切歌时用于同步预取歌词 */
    private val playbackItemObservers = CopyOnWriteArraySet<(PlaybackItemSnapshot) -> Unit>()

    /**
     * 返回当前媒体项快照，便于浮窗首次显示时补读原生已切到的曲目
     * @returns 当前媒体项身份，服务尚未启动或未装载时为 null
     */
    fun playbackItemSnapshot(): PlaybackItemSnapshot? =
        service?.playbackItemSnapshot()?.takeIf { it.itemKey.isNotEmpty() }

    /**
     * 注册媒体项切换监听并立即回放当前项，避免插件加载晚于切歌时漏接
     * @param observer - 接收当前媒体项身份的回调
     * @returns 取消注册的回调
     */
    fun addPlaybackItemObserver(observer: (PlaybackItemSnapshot) -> Unit): () -> Unit {
        playbackItemObservers.add(observer)
        playbackItemSnapshot()?.let(observer)
        return { playbackItemObservers.remove(observer) }
    }

    /** 通知后台监听方当前媒体项已切换 */
    fun notifyPlaybackItemChanged() {
        val snapshot = playbackItemSnapshot() ?: return
        playbackItemObservers.forEach { it(snapshot) }
    }

    /**
     * 淡入淡出时长，单位毫秒，0 表示播放与暂停直接切换
     *
     * 放在桥接单例而不是服务里：渲染层启动时就会下发这个设置，为存一个数字去绑定服务会顺带拉起前台通知
     */
    @Volatile
    var fadeDurationMs: Long = 0L

    /**
     * 是否启用音频焦点接管，默认开启以保持原有焦点暂停与归还续播行为
     *
     * 放在桥接单例而不是服务里：开关可能早于播放服务下发，关闭时也无需为保存设置拉起服务
     */
    @Volatile
    var audioFocusEnabled: Boolean = true

    /**
     * 推送事件
     * @param event - 事件名
     * @param payload - 事件负载
     */
    fun emit(event: String, payload: JSObject) {
        sink?.emit(event, payload)
    }
}

/**
 * 预置窗口里的一首曲目
 *
 * 音源地址与鉴权头由渲染层解析好再交过来：原生侧不掌握队列真值，
 * 冻结期间只能按这份清单逐首前进
 */
class NextWindowItem(
    val url: String,
    val headers: Map<String, String>,
    val mediaId: String,
    val metadata: MediaMetadata,
    val lyricKey: String = "",
)

/**
 * 原生自主续窗的队列登记项
 *
 * 渲染层在 arm 时把整条队列的可解析身份交过来；窗口耗尽前由原生按它续解析下一批曲址，
 * netease 走原生取址、local 直接装载文件路径，其余来源留给渲染层兜底
 */
internal class NativeQueueEntry(
    /** 队列下标 */
    val queueIndex: Int,
    /** 曲目 id */
    val trackId: String,
    /** 曲目来源，netease 可原生取址，local 用本地路径 */
    val source: String,
    /** 平台 songId，netease 取址用 */
    val songId: String,
    /** 平台扩展 id，酷狗 audioId / 咪咕 copyrightId 用 */
    val extId: String,
    /** 平台 mediaId，咪咕 contentId 用 */
    val contentId: String,
    /** QQ 音乐 mediaMid */
    val mediaMid: String,
    /** 平台专辑 id，酷狗 albumId 用 */
    val albumId: String,
    /** 本地文件路径，local 装载用 */
    val localPath: String,
    /** 标题 */
    val title: String,
    /** 歌手 */
    val artist: String,
    /** 专辑 */
    val album: String,
    /** 时长毫秒 */
    val durationMs: Long,
    /** 封面地址 */
    val coverUrl: String,
)

/**
 * 前台播放服务
 *
 * 播放器必须活在服务里：WebView 退到后台甚至 Activity 被回收后，音频与通知栏控制要继续可用。
 * MediaSessionService 会在开始播放时把自身提升为前台服务，通知栏与锁屏控制由 Media3 生成
 */
class SplayerPlaybackService : MediaSessionService() {
    companion object {
        /** 位置推送间隔，与渲染层 5Hz 的节流节奏保持一致 */
        private const val POSITION_INTERVAL_MS = 200L

        /** 窗口耗尽后补发曲尾事件的延迟序列，覆盖渲染层从节流到解冻的恢复时间 */
        private val ENDED_RETRY_DELAYS_MS = longArrayOf(5_000L, 30_000L, 120_000L, 300_000L)

        /** 预置历史保留上限，窗口重建后仍要保留几首已播曲目供通知栏上一首原生回退 */
        private const val WINDOW_HISTORY_LIMIT = 5

        /** 原生自主续窗触发阈值，剩余窗口项不多于该值时开始续窗 */
        private const val EXTEND_THRESHOLD = 5

        /** 单次自主续窗解析的曲目数 */
        private const val EXTEND_BATCH = 10

        /** 原生队列登记持久化文件名 */
        private const val NATIVE_QUEUE_FILE = "native_queue.json"

        /** 焦点链路日志标签，真机排查失焦暂停时过滤用 */
        private const val TAG_FOCUS = "SplayerFocus"

        /** 载入超时，超过后按失败返回，避免渲染层一直等待 */
        private const val PREPARE_TIMEOUT_MS = 15_000L

        /** FFT 推送的频段数，渲染层按索引读取，缺失索引按 0 处理 */
        private const val FFT_BINS = 64

        /** 频谱归一化上限，经验值，让常见音量落在 0..1 区间 */
        private const val FFT_SCALE = 60.0

        /** 通知栏点击回到应用时的请求码 */
        private const val REQUEST_OPEN_APP = 1001

        /** 自定义会话指令：下一首，队列真值在渲染层，原生只负责把意图抛回去 */
        const val ACTION_NEXT = "com.splayer.next.action.NEXT"

        /** 自定义会话指令：上一首 */
        const val ACTION_PREVIOUS = "com.splayer.next.action.PREVIOUS"

        /** 自定义会话指令：收藏当前曲目 */
        const val ACTION_TOGGLE_LIKE = "com.splayer.next.action.TOGGLE_LIKE"

        /** 播放通知的通道与 id，占位前台通知与正式播放通知共用，正式通知出现时原地覆盖 */
        private const val PLAYBACK_CHANNEL_ID = "splayer_playback"

        /** 播放通知 id */
        private const val PLAYBACK_NOTIFICATION_ID = 1001

        /** 服务侧日志标签，与 logcat 里现存的服务日志保持一致 */
        private const val TAG_SERVICE = "SplayerPlaybackService"

        /** 通知栏歌词行最大字符数，超出截断，避免把通知栏挤坏 */
        private const val LYRIC_TEXT_LIMIT = 40

        /** 需要向控制器声明的自定义指令，通知栏按钮据此出现在会话上 */
        private val CUSTOM_SESSION_ACTIONS = listOf(ACTION_PREVIOUS, ACTION_NEXT, ACTION_TOGGLE_LIKE)

        /** 淡入淡出的推进步长，12ms 一步，200ms 的默认时长约 16 步 */
        private const val FADE_STEP_MS = 12L

        /** 通知保活间隔，必须短于 Media3 的 10 分钟前台超时，否则暂停满超时后服务已退回后台 */
        private const val NOTIFICATION_KEEPALIVE_MS = 2 * 60 * 1000L

        /** 元数据里携带曲目 id 的键，通知栏收藏靠它在渲染层不在场时定位曲目 */
        const val EXTRA_TRACK_ID = "com.splayer.next.extra.TRACK_ID"

        /** 元数据里携带曲目来源的键，决定收藏能否在原生侧闭环 */
    const val EXTRA_SOURCE = "com.splayer.next.extra.SOURCE"
    /** 渲染层收藏状态版本，用于丢弃迟到的旧回写 */
    const val EXTRA_LIKED_REVISION = "com.splayer.next.extra.LIKED_REVISION"

        /** 元数据里携带播放项歌词归属键，渲染层据此把预置时间轴绑定到具体播放项 */
        const val EXTRA_ITEM_KEY = "com.splayer.next.extra.ITEM_KEY"

        /** 元数据里携带播放项在队列里的下标，重复曲目据此恢复准确位置 */
        const val EXTRA_QUEUE_INDEX = "com.splayer.next.extra.QUEUE_INDEX"

        /** 内存里最多保留的时间轴份数，只覆盖当前项与预置窗口，留少量余量 */
        private const val MAX_LYRIC_TIMELINES = 24

        /** 只有本地曲目的收藏能由原生直接落盘，其余来源依赖渲染层在线 */
        private const val SOURCE_LOCAL = "local"
    }

    /** 播放器实例，服务销毁时释放 */
    private var player: ExoPlayer? = null

    /** 播放音频属性，焦点开关切换时重设 handleAudioFocus */
    private lateinit var playbackAudioAttributes: AudioAttributes

    /** 媒体会话，负责通知栏、锁屏与蓝牙控制 */
    private var session: MediaSession? = null

    /** 通知栏展示的当前歌词行，空串表示无歌词，由渲染层推送 */
    @Volatile
    private var lyricLine: String = ""

    /** 紧随当前行的下一条歌词，无歌词时为空串 */
    @Volatile
    private var lyricNextLine: String = ""

    /** 通知正文用的歌词文本：首句还没开始时用下一条占位，避免正文只剩歌手 */
    private val notificationLyric: String
        get() = if (lyricLine.isNotEmpty()) lyricLine else lyricNextLine

    /** 是否把歌词行当作通知标题，曲名与歌手随之移到副标题 */
    @Volatile
    private var lyricAsTitle: Boolean = false

    /** 当前播放项的歌词归属键：装载批次 token 或预置窗口项自己的 lyricKey */
    @Volatile
    private var currentItemKey: String = ""

    /** 初次装载的当前项歌词归属键，窗口循环绕回队首时它没有窗口项的 extras，靠它保留时间轴 */
    @Volatile
    private var rootItemKey: String = ""

    /** 根媒体项没有自己的 metadata，保存渲染层最近一次为根曲目下发的展示数据 */
    @Volatile
    private var rootMetadata: MediaMetadata = MediaMetadata.EMPTY

    /** 根曲目的渲染层身份，绕回根项时补回，避免通知与收藏丢失归属 */
    @Volatile
    private var rootTrackId: String = ""

    /** 根曲目来源，绕回根项时与身份一并补回 */
    @Volatile
    private var rootSource: String = ""

    /** 按播放项身份索引的歌词时间轴，只存当前项与预置窗口所需的有限份 */
    private val lyricTimelines = LinkedHashMap<String, NotificationLyricTimeline>()

    /** 当前曲目是否已收藏，通知卡片据此切换爱心图标 */
    @Volatile
    private var likedCurrent: Boolean = false

    /** 当前曲目的渲染层 id，渲染层不在场时由原生据此代写收藏 */
    @Volatile
    private var currentTrackId: String = ""

    /** 当前曲目来源，非本地来源的收藏拿不到原生登录态，只能交回渲染层 */
    @Volatile
    private var currentSource: String = ""

    /** 曲目原始元数据，歌词标题模式下以它为基准派生，开关关闭后据此还原 */
    @Volatile
    private var baseMetadata: MediaMetadata = MediaMetadata.EMPTY

    /** MediaSession 当前读到的元数据，与元数据替身里那份保持一致，用来判断是否需要换替身 */
    @Volatile
    private var sessionMetadata: MediaMetadata = MediaMetadata.EMPTY

    /** 播放通知的构建入口，留一份最近产物供进不了前台时降级落地 */
    private var notificationProvider: PlaybackNotificationProvider? = null

    /** 系统均衡器，跟随播放会话 id 创建 */
    private var equalizer: Equalizer? = null

    /** 均衡器所挂的音频会话标识，会话变化后旧效果器必须重建 */
    private var equalizerSessionId: Int = C.AUDIO_SESSION_ID_UNSET

    /** 前置增益，ExoPlayer 没有独立的前置放大环节，用响度增强近似 */
    private var loudness: LoudnessEnhancer? = null

    /** 用户请求的均衡器设置，未成功落到音频会话前只作为待应用配置保留 */
    private var equalizerEnabled: Boolean = false
    private var equalizerBands: FloatArray = FloatArray(0)
    private var equalizerPreamp: Float = 0f

    /** 当前已实际写入系统效果器的状态，读取播放信息时只以它为准 */
    private var equalizerActive: Boolean = false
    private var equalizerAppliedBands: FloatArray = FloatArray(0)
    private var pitchSemitones: Int = 0
    private var pitchSync: Boolean = true

    /** 频谱采集器，仅在渲染层申请时创建 */
    private var visualizer: Visualizer? = null

    /** 当前载入批次标识，随事件一起下发，渲染层据此丢弃过期推送 */
    private var currentToken: String = ""

    /** 已预置进队列的后续曲目标识，顺序即播放顺序，非空时原生可以在曲尾自行前进 */
    private var armedMediaIds: List<String> = emptyList()

    /** 预置窗口是否覆盖完整一轮队列，为 true 时曲尾交给播放器整体循环 */
    private var loopWindow: Boolean = false

    /** 单曲循环开关，与窗口循环互斥，两者都由 applyPlaybackMode 落到播放器上 */
    private var repeatOne: Boolean = false

    /** 是否列表循环，窗口耗尽后原生按登记表绕回起点续播 */
    private var repeatList: Boolean = false

    /** 上一个生效的曲目标识，用来分辨同一首重播与整轮队列回到开头 */
    private var lastPlayedMediaId: String = ""
    // 最近一次观察到的当前媒体项下标：重复曲目共享规范歌词身份，只能用具体队列位置判断是否跨项循环
    private var lastObservedItemIndex: Int = -1

    /** 初次装载曲目在队列里的下标，窗口绕回根项时用来回填 */
    private var rootQueueIndex: Int = -1

    /** 原生当前媒体项对应的队列下标，渲染层重建后据此恢复播放项身份 */
    private var currentQueueIndex: Int = -1

    /** 载入结果回调，非 null 表示正在等待 READY */
    private var onPrepared: ((JSObject) -> Unit)? = null

    /** 载入失败回调 */
    private var onPrepareFailed: ((String) -> Unit)? = null

    /** 位置轮询句柄 */
    private val mainHandler = Handler(Looper.getMainLooper())

    /** 用户设定的音量，淡入淡出只改瞬时音量，状态快照与动画终点都以它为准 */
    private var userVolume: Float = 1f

    /** 进行中的淡入淡出任务，null 表示没有动画 */
    private var fadeRunnable: Runnable? = null

    /** 进行中动画的目标音量，等于用户音量时是淡入，0 时是淡出 */
    private var fadeTarget: Float = 0f

    /** 是否等真正出声时再淡入：缓冲期间先把动画跑完，听感上等于没有淡入 */
    private var fadeInPending: Boolean = false

    /** 当前生效的淡入淡出时长，0 表示直接切换 */
    private val fadeDuration: Long
        get() = SplayerPlayerBridge.fadeDurationMs

    /** 位置轮询任务，仅在播放中运行 */
    private val positionTask = object : Runnable {
        override fun run() {
            val exo = player ?: return
            if (!exo.isPlaying) return
            // 播放推进时由原生时间轴直接推进歌词，渲染层被冻结也不受影响
            if (syncTimelineLyricAt(exo.currentPosition)) pushSessionMetadata()
            val payload = JSObject()
            payload.put("position", exo.currentPosition)
            payload.put("duration", max(0L, exo.duration))
            payload.put("token", currentToken)
            // 渲染进程冻结时推送会在 WebView 队列里积压，带出原始时刻供渲染层丢弃过期帧
            payload.put("emittedAt", System.currentTimeMillis())
            SplayerPlayerBridge.emit("position", payload)
            mainHandler.postDelayed(this, POSITION_INTERVAL_MS)
        }
    }

    /** 上一次保活检查的时刻，用来发现主线程被整段冻结 */
    private var lastKeepAliveAt = 0L

    /**
     * 通知保活任务
     *
     * 进程被系统当作缓存应用时主线程会被整段冻结，Media3 这期间的增量推送会整批丢掉，
     * 卡片就停在冻结前那一帧。这里按期对账：卡片被划掉就重建一条，主线程明显被冻结过就
     * 整份重发一次会话状态，其余情况只确认前台身份还在
     */
    private val notificationKeepAliveTask = object : Runnable {
        override fun run() {
            val now = SystemClock.elapsedRealtime()
            val gap = now - lastKeepAliveAt
            lastKeepAliveAt = now
            val exo = player
            if (exo != null && exo.mediaItemCount > 0) {
                // 定时任务迟到两轮以上只可能是主线程被冻结，正常调度差不了这么多
                val frozen = gap > NOTIFICATION_KEEPALIVE_MS * 2
                if (frozen) {
                    ProcessGuard.note(
                        this@SplayerPlaybackService,
                        "通知保活迟到 ${gap}ms，按冻结处理并整份重发会话状态",
                    )
                    // 冻结期间会话推送可能整批丢失，换一个替身让 Media3 把状态与元数据整份重读一遍
                    pushSessionMetadata(force = true)
                    refreshNotification()
                } else if (postedPlaybackNotification() == null) {
                    refreshNotification()
                } else {
                    keepForegroundWhileLoaded()
                }
            }
            mainHandler.postDelayed(this, NOTIFICATION_KEEPALIVE_MS)
        }
    }

    /** 原生自主续窗的队列登记，按 queueIndex 升序 */
    private val nativeQueue = ArrayList<NativeQueueEntry>()

    /** 原生取址的音质档位，随队列登记一起下发 */
    private var nativeQueueLevel = "exhigh"

    /** 持久化时的播放位置，服务重启续播用 */
    private var persistedPositionMs = 0L

    /** 渲染层音质档位，酷狗与 QQ 音乐降档链用 */
    private var nativeSongLevel = "hq"

    /** 续窗解析是否在途，防止并发重复续窗 */
    private val extendInFlight = AtomicBoolean(false)

    /** 原生续窗媒体项序号，mediaId 形如 nq:<serial>:<queueIndex> */
    private val extendSerial = AtomicLong(0)

    /** 续窗解析线程池 */
    private val extendExecutor = Executors.newSingleThreadExecutor()

    /** 曲尾补发进度，指向 ENDED_RETRY_DELAYS_MS 的下一档 */
    private var endedRetryIndex = 0

    /** 曲尾补发任务，渲染层漏收首条事件时按延迟序列重发 */
    private val endedRetryTask = Runnable {
        val exo = player ?: return@Runnable
        if (exo.playbackState != Player.STATE_ENDED) return@Runnable
        val payload = JSObject()
        payload.put("token", currentToken)
        payload.put("mediaId", exo.currentMediaItem?.mediaId.orEmpty())
        payload.put("queueExhausted", true)
        SplayerPlayerBridge.emit("ended", payload)
        scheduleEndedRetry()
    }

    /** 排下一档曲尾补发 */
    private fun scheduleEndedRetry() {
        if (endedRetryIndex >= ENDED_RETRY_DELAYS_MS.size) return
        mainHandler.postDelayed(endedRetryTask, ENDED_RETRY_DELAYS_MS[endedRetryIndex])
        endedRetryIndex += 1
    }

    /** 取消曲尾补发，装载、恢复播放或离开 ENDED 态时调用 */
    private fun cancelEndedRetries() {
        mainHandler.removeCallbacks(endedRetryTask)
        endedRetryIndex = 0
    }

    /** 播放器监听，负责把状态变化翻译成事件 */
    private val playerListener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            // 会话还在就不能让系统回收界面：暂停后退后台同样会整页重载，悬浮歌词也会被关掉
            val state = when (playbackState) {
                Player.STATE_IDLE -> "IDLE"
                Player.STATE_BUFFERING -> "BUFFERING"
                Player.STATE_READY -> "READY"
                else -> "ENDED"
            }
            RendererKeepAlive.update(playbackState != Player.STATE_IDLE, state)
            when (playbackState) {
                Player.STATE_READY -> {
                    cancelEndedRetries()
                    ensureEqualizerApplied()
                    resolvePrepared()
                    emitStateChanged()
                    // 就绪后才有时长的真值，这里回写一次给会话元数据
                    syncSessionDuration()
                }

                Player.STATE_ENDED -> {
                    emitStateChanged()
                    val payload = JSObject()
                    payload.put("token", currentToken)
                    payload.put("mediaId", player?.currentMediaItem?.mediaId.orEmpty())
                    // 预置窗口耗尽才会走到这里，明确告诉渲染层该由它续接队列而不是静默停在 IDLE
                    payload.put("queueExhausted", armedMediaIds.isEmpty())
                    SplayerPlayerBridge.emit("ended", payload)
                    if (armedMediaIds.isEmpty()) {
                        // 列表循环在登记表还有曲目时由原生绕回起点续播，渲染层被冻结也能继续；
                        // 其余模式保持停止并按延迟序列重发曲尾，渲染层用代次过滤不重复推进
                        if (repeatList && wrapWindowFromStart()) {
                            Log.i("SplayerPlayback", "列表循环窗口耗尽，原生绕回起点续播")
                        } else {
                            scheduleEndedRetry()
                        }
                    }
                }

                Player.STATE_IDLE, Player.STATE_BUFFERING -> {
                    cancelEndedRetries()
                    emitStateChanged()
                }
            }
            // 播放/暂停图标取自通知重建时的会话状态，这里补一次重建，避免图标停在上一档
            refreshNotification()
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            emitStateChanged()
            refreshNotification()
            mainHandler.removeCallbacks(positionTask)
            if (!isPlaying) return
            mainHandler.postDelayed(positionTask, POSITION_INTERVAL_MS)
            // 缓冲结束后才真正出声，这时起淡入才听得见
            if (fadeInPending) {
                fadeInPending = false
                startFade(userVolume, fadeDuration)
            }
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            // 焦点由 ExoPlayer 内建 AudioFocusManager 管理，这里的回调只负责刷新通知图标
            refreshNotification()
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            if (mediaItem == null) return
            // SEEK 覆盖"通知栏与耳机键由原生接管前进"这一路，AUTO/REPEAT 覆盖曲尾自行前进与单曲循环
            if (reason != Player.MEDIA_ITEM_TRANSITION_REASON_AUTO &&
                reason != Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT &&
                reason != Player.MEDIA_ITEM_TRANSITION_REASON_SEEK
            ) {
                return
            }
            handleMediaItemTransition(mediaItem, reason)
        }

        override fun onEvents(player: Player, events: Player.Events) {
            // 时间轴增删窗口项会让下标平移，这里持续对齐当前媒体项位置，避免误判循环回绕
            lastObservedItemIndex = player.currentMediaItemIndex
        }

        override fun onPlayerError(error: PlaybackException) {
            val failed = onPrepareFailed
            clearPrepared()
            val payload = JSObject()
            payload.put("message", describeError(error))
            payload.put("token", currentToken)
            httpStatusOf(error)?.let { payload.put("httpStatus", it) }
            SplayerPlayerBridge.emit("error", payload)
            failed?.invoke(describeError(error))
            emitStateChanged()
        }
    }

    /** 会话回调，接受控制器并把自定义指令转成事件 */
    private val sessionCallback = object : MediaSession.Callback {
        /**
         * 接受控制器并声明自定义指令
         *
         * 通知栏的上一首、下一首、收藏走自定义会话指令，不在这里声明的话控制器看不到这些指令，
         * 对应的按钮会被 Media3 的显示约束过滤掉
         * @param session - 当前会话
         * @param controller - 发起连接的控制器
         * @returns 连接结果
         */
        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
        ): MediaSession.ConnectionResult {
            val commands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
            for (action in CUSTOM_SESSION_ACTIONS) commands.add(SessionCommand(action, Bundle.EMPTY))
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailableSessionCommands(commands.build())
                .build()
        }

        /**
         * 拦截通知栏与锁屏的上一首、下一首
         *
         * 队列真值在渲染层，窗口里没有预置项时把指令转成事件由渲染层裁决切哪一首。
         * 窗口里还有下一首时不在这里代跑：Media3 会把同一按键的请求在放行后再交给
         * LyricTitlePlayer.seekToNextMediaItem 执行一次，两处都 seek 就会跳两首
         * @param session - 当前会话
         * @param controller - 发起指令的控制器
         * @param playerCommand - 被请求的播放器指令
         * @returns 转给渲染层时返回失败以阻止 Media3 再执行一遍，其余放行
         */
        override fun onPlayerCommandRequest(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            playerCommand: Int,
        ): Int {
            val type = when (playerCommand) {
                Player.COMMAND_SEEK_TO_NEXT,
                Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
                -> "next"

                Player.COMMAND_SEEK_TO_PREVIOUS,
                Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
                -> "prev"

                else -> return SessionResult.RESULT_SUCCESS
            }
            val exo = player
            Log.i("SplayerSkip", "skip via onPlayerCommandRequest type=$type hasNext=${exo?.hasNextMediaItem()}")
            if (type == "next" && exo != null && exo.hasNextMediaItem()) return SessionResult.RESULT_SUCCESS
            if (type == "prev" && exo != null && exo.hasPreviousMediaItem()) return SessionResult.RESULT_SUCCESS
            val payload = JSObject()
            payload.put("type", type)
            SplayerPlayerBridge.emit("command", payload)
            return SessionResult.RESULT_ERROR_NOT_SUPPORTED
        }

        override fun onAddMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>,
        ): ListenableFuture<MutableList<MediaItem>> {
            val resolved = mediaItems.map { item ->
                val uri = item.requestMetadata.mediaUri ?: item.localConfiguration?.uri
                if (uri == null) item else item.buildUpon().setUri(uri).build()
            }
            return Futures.immediateFuture(resolved.toMutableList())
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: Bundle,
        ): ListenableFuture<SessionResult> {
            val action = customCommand.customAction
            // 本地曲目的收藏由服务自己翻转并落盘，渲染层被冻结时也能立刻生效
            if (action == ACTION_TOGGLE_LIKE && toggleLikeFromNotification()) {
                return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
            }
            val type = when (action) {
                ACTION_NEXT -> "next"
                ACTION_PREVIOUS -> "prev"
                ACTION_TOGGLE_LIKE -> "toggleLike"
                else -> null
            }
            if (type != null) {
                // 渲染层被冻结时通知栏的下一首也得能走，预置窗口里还有下一首就直接由原生前进
                val exo = player
                Log.i("SplayerSkip", "skip via onCustomCommand type=$type hasNext=${exo?.hasNextMediaItem()}")
                if (type == "next" && exo != null && exo.hasNextMediaItem()) {
                    exo.seekToNextMediaItem()
                    return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                if (type == "prev" && exo != null && exo.hasPreviousMediaItem()) {
                    exo.seekToPreviousMediaItem()
                    return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                if (type == "next" && exo != null && !exo.hasNextMediaItem()) {
                    // 窗口尾部按下一首时先尽力续窗，解析完成前仍转渲染层兜底
                    maybeExtendWindow()
                }
                val payload = JSObject()
                payload.put("type", type)
                SplayerPlayerBridge.emit("command", payload)
            }
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
        }
    }

    override fun onCreate() {
        super.onCreate()
        SplayerPlayerBridge.service = this
        ProcessGuard.onProcessStart(this)
        startForegroundPlaceholder()

        playbackAudioAttributes = androidx.media3.common.AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        val exo = ExoPlayer.Builder(this).build()
        // 焦点统一交给 ExoPlayer 内建 AudioFocusManager：任何 loss 都会暂停、短暂丢失自动续播，
        // 申请与回调都挂在 Media3 的标准链路上，不再与自管 AudioFocusRequest 双链并存
        exo.setAudioAttributes(playbackAudioAttributes, SplayerPlayerBridge.audioFocusEnabled)
        Log.i(
            TAG_FOCUS,
            "服务就绪 焦点接管=${SplayerPlayerBridge.audioFocusEnabled}（ExoPlayer 内建焦点管理）",
        )
        exo.setHandleAudioBecomingNoisy(true)
        // 息屏后 CPU 与网络会被系统挂起，缓冲耗尽就会断流；清单已声明 WAKE_LOCK，这里让播放期间持有唤醒锁
        exo.setWakeMode(C.WAKE_MODE_NETWORK)
        exo.addListener(playerListener)
        player = exo

        // 会话绑定只读替身，真播放器不受影响；换替身只会重发元数据，不会重建音频
        val sessionBuilder = MediaSession.Builder(this, LyricTitlePlayer(exo, sessionMetadata, ::dispatchSkip))
            .setCallback(sessionCallback)
        val loader = NotificationBitmapLoader(this, httpClient())
        sessionBuilder.setBitmapLoader(loader)
        val mediaSession = sessionBuilder.build()
        packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
            val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            val pending = PendingIntent.getActivity(this, REQUEST_OPEN_APP, SessionActivityLaunch.applyFlags(launch), flags)
            mediaSession.setSessionActivity(pending)
        }
        session = mediaSession
        mediaSession.setMediaButtonPreferences(buildMediaButtons(liked = false))
        // 通知卡交给 Media3 默认 provider：Android 13 的系统媒体卡自带原生进度条与拖动，
        // 旧的自绘卡没有进度条、每帧还要做模糊，构建一次要十几秒，前台服务状态被拖到播放开始后 20 秒才建立
        val defaultProvider = DefaultMediaNotificationProvider.Builder(this)
            .setNotificationId(PLAYBACK_NOTIFICATION_ID)
            .setChannelId(PLAYBACK_CHANNEL_ID)
            .setChannelName(R.string.notification_channel_playback)
            .build()
            .apply { setSmallIcon(R.drawable.ic_stat_music) }
        val recordingProvider = PlaybackNotificationProvider(defaultProvider)
        notificationProvider = recordingProvider
        setMediaNotificationProvider(recordingProvider)
        addSession(mediaSession)
        // 默认策略在播放器 IDLE（曲终、报错、被系统打断）时就撤掉卡片，用户看到的是控件自己消失；
        // 改成始终保留，主动 stop 会清空媒体项、时间线为空，那时照样撤，语义不变
        setShowNotificationForIdlePlayer(MediaSessionService.SHOW_NOTIFICATION_FOR_IDLE_PLAYER_ALWAYS)
        lastKeepAliveAt = SystemClock.elapsedRealtime()
        mainHandler.postDelayed(notificationKeepAliveTask, NOTIFICATION_KEEPALIVE_MS)
        // Android 12+ 禁止后台应用重新进入前台服务，Media3 遇到该异常默认静默吞掉；
        // 接一份日志，真机复现时能直接从 logcat 判断后台播放是否被系统拦下
        setListener(
            object : MediaSessionService.Listener {
                override fun onForegroundServiceStartNotAllowedException() {
                    Log.w(
                        "SplayerPlaybackService",
                        "系统拒绝重新进入前台服务，后台播放可能随时被回收",
                    )
                    // 这一次更新已经被 Media3 丢掉了，改用普通 notify 把卡片内容补上
                    fallbackToNotify()
                }
            },
        )
        // 进程被杀后服务重启时按持久化登记自主续播，渲染层不在场也能恢复出声
        if (restoreNativeQueue()) restoreFromNativeQueue()
    }

    /**
     * 提前进入前台服务状态
     *
     * Media3 要等通知构建完成才调用 startForeground，真机上这段空窗期里服务没有前台身份，
     * 别的应用冷启动占内存时最先被系统回收；先用一条占位通知占住位置，
     * 正式播放通知随后以同一个 id 原地覆盖
     */
    private fun startForegroundPlaceholder() {
        ensurePlaybackChannel()
        val notification = NotificationCompat.Builder(this, PLAYBACK_CHANNEL_ID)
            .setContentTitle(getString(R.string.app_name))
            .setSmallIcon(R.drawable.ic_stat_music)
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    PLAYBACK_NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
                )
            } else {
                startForeground(PLAYBACK_NOTIFICATION_ID, notification)
            }
        }.onFailure { Log.w(TAG_SERVICE, "进入前台服务失败：${it.message}") }
    }

    /**
     * 创建播放通知通道
     *
     * 通道只在自绘卡里创建过，改成系统卡后没人建，这里补齐；优先级保持低，避免出声干扰
     */
    private fun ensurePlaybackChannel() {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(PLAYBACK_CHANNEL_ID) != null) {
            return
        }
        val channel = NotificationChannel(
            PLAYBACK_CHANNEL_ID,
            getString(R.string.notification_channel_playback),
            NotificationManager.IMPORTANCE_LOW,
        )
        channel.setShowBadge(false)
        manager.createNotificationChannel(channel)
    }

    /**
     * 让 Media3 按当前状态重画一次通知
     *
     * 图标由通知重建时读到的会话状态决定：暂停只改 playWhenReady、真正出声才改 isPlaying，
     * 中间没有通知重建，图标就停在上一次的样子。重建时要不要留前台由
     * [onUpdateNotificationAsync] 统一裁决，这里不抢前台身份，免得和 Media3 自己的判定打架
     */
    private fun refreshNotification() {
        if (session == null) return
        mainHandler.post {
            if (session != null) triggerNotificationUpdate()
        }
    }

    /**
     * 把服务重新顶回前台
     *
     * 前台身份正常由通知更新自己维持，这里只兜住 Media3 判定无需前台却仍留着队列的情况：
     * 服务一掉前台身份，应用被缓存后连进程带通知一起回收，表现就是暂停一段时间后控件失效
     */
    private fun keepForegroundWhileLoaded() {
        val exo = player ?: return
        // 主动 stop 后队列为空，这里不再续命，让服务按正常路径退场
        if (exo.mediaItemCount == 0 || isPlaybackOngoing()) return
        val posted = postedPlaybackNotification() ?: return
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    posted.id,
                    posted.notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
                )
            } else {
                startForeground(posted.id, posted.notification)
            }
        }.onFailure { ProcessGuard.note(this, "重新进入前台服务失败：${it.message}") }
    }

    /** 取回 Media3 自己发出去的那条播放通知，重占前台要复用同一 id 与内容，不能再造一条 */
    private fun postedPlaybackNotification(): StatusBarNotification? {
        val manager = getSystemService(NotificationManager::class.java) ?: return null
        return manager.activeNotifications.firstOrNull { it.id == PLAYBACK_NOTIFICATION_ID }
    }

    /**
     * 裁决通知更新时要不要留在前台
     *
     * 默认实现只在播放进行中留前台：暂停满 10 分钟（DEFAULT_FOREGROUND_SERVICE_TIMEOUT_MS）就
     * stopForeground(DETACH)，通知还在、前台身份却没了，应用随后被系统当成缓存进程冻结，
     * 这期间的会话推送与通知重建全部停摆，卡片就停在冻结前那一帧。队列里还有歌时一律留前台，
     * 由 Media3 自己维持，状态变化与控件重绘才不会依赖进程是否还在活跃
     * @param session - 需要更新通知的会话
     * @param startInForegroundRequired - Media3 建议本次是否进入前台
     * @returns 通知更新完成的 future
     */
    override fun onUpdateNotificationAsync(
        session: MediaSession,
        startInForegroundRequired: Boolean,
    ): ListenableFuture<Void?> {
        val keepForeground = startInForegroundRequired || (player?.mediaItemCount ?: 0) > 0
        // 只在「本该退回后台、却仍留着队列」的这一次记一笔，避免每次通知重建都刷日志
        if (keepForeground && !startInForegroundRequired && !isPlaybackOngoing()) {
            Log.i(TAG_SERVICE, "暂停中仍留前台：队列里还有歌")
        }
        return super.onUpdateNotificationAsync(session, keepForeground)
    }

    /**
     * 进不了前台时改用普通通知更新落地
     *
     * Media3 发现需要前台却起不来时，整次更新连同卡片内容一起作废（异常只经
     * MediaSessionService.Listener 露一次面，triggerNotificationUpdate 内部吞掉返回值），
     * 通知栏就停在旧曲目上。notify() 不要求前台资格，用它把最后构建的内容补上
     */
    private fun fallbackToNotify() {
        val built = notificationProvider?.latest ?: return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        runCatching { manager.notify(built.notificationId, built.notification) }
            .onFailure { ProcessGuard.note(this, "通知降级落地失败：${it.message}") }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        // 进程被回收后系统会以空 intent 重启服务，只有队列真的空了才该收摊：
        // 重启时列表还在的话 Media3 会从会话状态把播放接着拉起来，先自停就会把这一手弄丢
        if (intent == null) {
            val items = player?.mediaItemCount ?: 0
            ProcessGuard.note(this, "服务被系统以空 intent 重启，剩余媒体项 $items")
            // 持久化队列登记还在时不收摊：续播取址在后台进行，等 prepare 接上
            if (items == 0 && nativeQueue.isEmpty()) {
                stopSelf()
                return START_NOT_STICKY
            }
        }
        return START_STICKY
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    override fun onTaskRemoved(rootIntent: Intent?) {
        // 划掉最近任务不等于停止播放：暂停态也要留住会话与通知，等用户回来继续播
        ProcessGuard.note(this, "从最近任务移除，剩余媒体项 ${player?.mediaItemCount ?: 0}")
        if (player?.mediaItemCount == 0) {
            // 服务马上要停，动画的收尾回调不能再落到这里
            fadeInPending = false
            cancelFade()
            stopSelf()
        }
    }

    override fun onDestroy() {
        // 服务没了就没有会话，界面回到可牺牲状态
        RendererKeepAlive.update(false, "IDLE")
        // 动画回调晚于播放器释放会往已释放的实例写音量，先作废
        fadeInPending = false
        cancelFade(restoreVolume = false)
        mainHandler.removeCallbacks(positionTask)
        mainHandler.removeCallbacks(notificationKeepAliveTask)
        cancelEndedRetries()
        extendExecutor.shutdownNow()
        lyricTimelines.clear()
        clearPrepared()
        releaseVisualizer()
        releaseEqualizer()
        session?.release()
        session = null
        player?.release()
        player = null
        if (SplayerPlayerBridge.service === this) {
            SplayerPlayerBridge.service = null
        }
        ProcessGuard.onCleanExit(this)
        super.onDestroy()
    }

    /**
     * 载入一个音源并等待可播
     * @param url - 已解析的音源地址，可为 http(s)、file、content
     * @param headers - 流媒体鉴权头，本地文件传空表
     * @param token - 批次标识，随事件回传
     * @param autoPlay - 就绪后是否立即播放
     * @param queueIndex - 根曲目在队列里的下标，未知为 -1
     * @param onReady - 可播放回调，携带时长与格式
     * @param onFailed - 失败回调
     * @param metadataJson - 根曲目元数据，重启续播时由原生登记快照构造，常规装载传 null
     */
    fun prepare(
        url: String,
        headers: Map<String, String>,
        token: String,
        autoPlay: Boolean,
        queueIndex: Int,
        onReady: (JSObject) -> Unit,
        onFailed: (String) -> Unit,
        metadataJson: JSONObject? = null,
    ) {
        val exo = player
        if (exo == null) {
            onFailed("播放器尚未初始化")
            return
        }
        currentToken = token
        currentQueueIndex = queueIndex
        rootQueueIndex = queueIndex
        // 新装载会换掉整个播放列表，旧归属键与预取时间轴一并作废，等渲染层重新下发
        currentItemKey = token
        rootItemKey = token
        if (metadataJson != null) {
            // 重启续播没有渲染层推送，直接用登记快照构造根曲目元数据，
            // 通知栏与渲染层接管快照才能拿到真实的曲目 id 与来源
            rootMetadata = buildPlaybackMetadata(metadataJson)
            rootTrackId = metadataJson.optString("trackId", "")
            rootSource = metadataJson.optString("source", "")
            baseMetadata = rootMetadata
        } else {
            rootMetadata = MediaMetadata.EMPTY
            rootTrackId = ""
            rootSource = ""
        }
        lyricTimelines.clear()
        onPrepared = onReady
        onPrepareFailed = onFailed
        // 换曲前还在跑的淡入淡出必须作废，否则收尾回调会把新曲的音量改掉
        fadeInPending = false
        cancelFade()
        // 换歌立刻清掉上一首的歌词，等渲染层推送新歌词后再显示
        lyricLine = ""
        lyricNextLine = ""
        // 载入会替换整条播放列表，之前预置的窗口与窗口循环随之失效
        armedMediaIds = emptyList()
        loopWindow = false
        cancelEndedRetries()
        // 换歌后的第一次切歌一律按前进处理，避免把单曲循环误判成整轮回到开头
        lastPlayedMediaId = token
        applyPlaybackMode()
        SplayerPlayerBridge.notifyPlaybackItemChanged()

        val item = MediaItem.Builder()
            .setUri(resolveUri(url))
            .setMediaId(token)
            .setMediaMetadata(MediaMetadata.EMPTY)
            .build()
        val httpFactory = OkHttpDataSource.Factory(httpClient())
            .setDefaultRequestProperties(headers)
        val dataSource = DefaultDataSource.Factory(this, httpFactory)
        val source = ProgressiveMediaSource.Factory(dataSource).createMediaSource(item)

        exo.setMediaSource(source)
        // 焦点由 ExoPlayer 内建管理，playWhenReady 置真时会自行申请
        val canAutoPlay = autoPlay
        // 只有确定会淡入时才先静音，关掉淡入淡出时必须直接给用户音量
        if (canAutoPlay && userVolume > 0f && fadeDuration > 0L) {
            exo.volume = 0f
            fadeInPending = true
        } else {
            exo.volume = userVolume
            fadeInPending = false
        }
        exo.playWhenReady = canAutoPlay
        exo.prepare()

        mainHandler.postDelayed({ failPrepared("载入超时") }, PREPARE_TIMEOUT_MS)
    }

    /**
     * 运行时切换音频焦点接管
     *
     * 重设 ExoPlayer 的 handleAudioFocus：关闭后焦点变化不再影响播放，
     * 开启后从下一次申请起恢复接管，不改变当前播放状态
     * @param enabled - 目标开关状态
     */
    fun setAudioFocusEnabled(enabled: Boolean) {
        Log.i(TAG_FOCUS, "焦点开关切换 enabled=$enabled")
        player?.setAudioAttributes(playbackAudioAttributes, enabled)
    }

    /** 开始播放，从暂停或停止态起步时按设置淡入 */
    fun play() {
        val exo = player ?: return
        ensureEqualizerApplied()
        // ExoPlayer 会在 playWhenReady 置真时自行申请焦点
        if (userVolume <= 0f) {
            // 音量为 0 时淡入没有意义，直接按静音播放
            cancelFade()
            fadeInPending = false
            exo.volume = 0f
            exo.play()
            return
        }
        if (fadeRunnable != null) {
            if (fadeTarget == userVolume) {
                // 淡入已经在跑，重复点播放不再重启动画
                exo.play()
                return
            }
            // 暂停淡出还没落地：就地反向淡入，不先归零再起
            fadeInPending = false
            startFade(userVolume, fadeDuration)
            exo.play()
            return
        }
        if (exo.playWhenReady || exo.isPlaying) {
            // 已经在播，只把瞬时音量补给用户值
            exo.volume = userVolume
            exo.play()
            return
        }
        // 从暂停或停止态起步：先静音，等真正出声时由 isPlaying 回调起淡入
        if (fadeDuration > 0L) {
            exo.volume = 0f
            fadeInPending = true
        } else {
            exo.volume = userVolume
            fadeInPending = false
        }
        exo.play()
    }

    /** 暂停播放，按设置淡出后再真正暂停，用户主动暂停要放弃焦点并清掉焦点中断标记 */
    fun pause() {
        val exo = player ?: return
        fadeInPending = false
        // 淡出已经在跑，重复点暂停不再重启动画
        if (fadeRunnable != null && fadeTarget == 0f) return
        if (!exo.playWhenReady && !exo.isPlaying) {
            // 已经停在暂停态，只需要把可能残留的瞬时音量归位
            cancelFade()
            exo.volume = userVolume
            return
        }
        if (userVolume <= 0f) {
            cancelFade()
            exo.volume = 0f
            exo.pause()
            return
        }
        startFade(0f, fadeDuration) {
            val current = player
            current?.pause()
            // 暂停后把瞬时音量还给用户值：通知栏与耳机键绕过这里直接 play，
            // 音量留在 0 会让那种恢复变成静音播放
            current?.volume = userVolume
        }
    }

    /** 停止播放并清空媒体项，事件里的 token 随之失效 */
    fun stop() {
        val exo = player ?: return
        // 停止意味着队列真值已不可续：登记与持久化一并作废，避免下次服务重启续播过期曲目
        synchronized(nativeQueue) { nativeQueue.clear() }
        runCatching { File(filesDir, NATIVE_QUEUE_FILE).delete() }
        // 停止是硬切，动画的收尾回调必须先作废
        fadeInPending = false
        cancelFade()
        exo.volume = userVolume
        exo.stop()
        exo.clearMediaItems()
        mainHandler.removeCallbacks(positionTask)
        currentToken = ""
        currentQueueIndex = -1
        rootQueueIndex = -1
        currentItemKey = ""
        rootItemKey = ""
        rootMetadata = MediaMetadata.EMPTY
        rootTrackId = ""
        rootSource = ""
        lyricTimelines.clear()
        lyricLine = ""
        lyricNextLine = ""
        emitStateChanged()
    }

    /**
     * 跳转到指定位置
     *
     * 拖动进度条会打断淡入淡出；如果被打断的是淡出，说明这次暂停还没落地，这里补上，避免暂停被拖动吞掉
     * @param positionMs - 目标毫秒位置
     */
    fun seekTo(positionMs: Long) {
        val exo = player ?: return
        val pausePending = fadeRunnable != null && fadeTarget == 0f
        cancelFade()
        if (pausePending) exo.pause()
        exo.seekTo(max(0L, positionMs))
        // 暂停时拖动进度没有位置心跳，这里按目标位置立刻重算当前行
        if (syncTimelineLyricAt(max(0L, positionMs))) pushSessionMetadata()
    }

    /**
     * 用渲染层算好的窗口替换原生队列里的后续曲目
     *
     * 渲染层醒着时曲尾由它自己切歌，这里只是把后面几首提前备好；渲染层被冻结后曲尾由
     * Media3 直接前进，窗口耗尽前不会断播。已有尾部仍是目标窗口的前缀时只追加缺少的几首，
     * 避免每次联动都丢掉下一首已经做好的缓冲
     * @param items - 按播放顺序排列的后续曲目，音源已由渲染层解析
     * @param loop - 窗口是否覆盖完整一轮队列，为 true 时曲尾交给播放器整体循环
     */
    fun applyNextWindow(items: List<NextWindowItem>, loop: Boolean) {
        val exo = player ?: return
        val current = exo.currentMediaItem?.mediaId ?: return
        // 重复预置当前曲会白占一个队列项，也会让通知栏下一首原地打转
        val desired = items.filter { it.mediaId.isNotEmpty() && it.mediaId != current }
        val desiredIds = desired.map { it.mediaId }
        val tail = tailIds(exo)
        // 队列只剩当前一首时窗口为空，整轮循环只能交给播放器自己兜住
        loopWindow = loop && (desiredIds.isNotEmpty() || exo.mediaItemCount <= 1)
        applyPlaybackMode()
        when {
            // 播放器里已经是同一轮队列，沿用现有媒体项，切歌时不动队列才不打断缓冲
            ringIds(exo) == desiredIds -> Unit
            // 尾部只是目标窗口的前缀，补上后面几首即可
            !loopWindow && isPrefix(tail, desiredIds) -> {
                desired.drop(tail.size).forEach { exo.addMediaSource(sourceOf(it)) }
            }
            else -> {
                // 非窗口循环时保留已播历史，通知栏上一首才能不依赖渲染层原生回退
                clearWindow(exo, !loopWindow)
                desired.forEach { exo.addMediaSource(sourceOf(it)) }
            }
        }
        armedMediaIds = tailIds(exo)
        pruneLyricTimelines()
        if (!loopWindow) maybeExtendWindow()
    }

    /**
     * 用渲染层 arm 附带的整队列快照重建原生登记
     *
     * 只有可由原生解析或直接装载的来源会进登记；进程被杀重启后按持久化文件自主续播
     * @param entries - 队列登记项，按队列顺序排列
     * @param level - 网易云取址的音质档位
     */
    internal fun syncNativeQueue(entries: List<NativeQueueEntry>, level: String, songLevel: String) {
        nativeQueue.clear()
        nativeQueue.addAll(entries)
        nativeQueueLevel = level
        nativeSongLevel = songLevel
        persistNativeQueue()
    }

    /**
     * 剩余窗口不多时由原生自主续窗
     *
     * 窗口耗尽前用登记表解析下一批曲址并直接追加到播放器尾部，
     * 渲染层被冻结时曲尾连播仍能继续；解析失败静默跳过，交回渲染层兜底
     */
    private fun maybeExtendWindow() {
        val exo = player ?: return
        if (repeatOne || nativeQueue.isEmpty()) return
        if (!extendInFlight.compareAndSet(false, true)) return
        // 主线程快照播放器状态，后台线程只做取址，不触碰 ExoPlayer
        val playedIndex = currentQueueIndex
        val tailIndexes = tailQueueIndexes(exo)
        extendExecutor.execute {
            val appended = ArrayList<NativeQueueEntry>()
            val sources = ArrayList<Pair<NativeQueueEntry, String>>()
            try {
                val candidates = synchronized(nativeQueue) {
                    nativeQueue
                        .filter { it.queueIndex > playedIndex && it.queueIndex !in tailIndexes }
                        .sortedBy { it.queueIndex }
                        .take(EXTEND_BATCH)
                }
                for (entry in candidates) {
                    val url = resolveEntryUrl(entry) ?: continue
                    appended.add(entry)
                    sources.add(entry to url)
                }
            } finally {
                mainHandler.post {
                    extendInFlight.set(false)
                    if (sources.isNotEmpty()) appendResolvedEntries(sources)
                }
            }
        }
    }

    /**
     * 解析单个登记项的可装载地址
     * @param entry - 队列登记项
     * @returns 地址，该来源无法原生解析时为 null
     */
    private fun resolveEntryUrl(entry: NativeQueueEntry): String? =
        NativeTrackResolvers.resolve(applicationContext, entry, nativeSongLevel, nativeQueueLevel)?.url

    /**
     * 窗口耗尽且列表循环时，从登记表起点解析一批并续播
     *
     * 渲染层被冻结也能绕回队首；解析失败或登记为空返回 false，交回曲尾重发兜底
     * @returns 是否已发起续播
     */
    private fun wrapWindowFromStart(): Boolean {
        if (player == null) return false
        if (repeatOne) return false
        val candidates = synchronized(nativeQueue) {
            nativeQueue.sortedBy { it.queueIndex }.take(EXTEND_BATCH)
        }
        if (candidates.isEmpty()) return false
        if (!extendInFlight.compareAndSet(false, true)) return false
        extendExecutor.execute {
            val sources = ArrayList<Pair<NativeQueueEntry, String>>()
            try {
                for (entry in candidates) {
                    val url = resolveEntryUrl(entry) ?: continue
                    sources.add(entry to url)
                }
            } finally {
                mainHandler.post {
                    extendInFlight.set(false)
                    if (sources.isNotEmpty()) {
                        appendResolvedEntries(sources)
                        // ENDED 态下 playWhenReady 通常仍在，追加后 Media3 会自行推进；
                        // 显式 play 兜住被焦点中断等场景清掉的续播意愿
                        runCatching { player?.play() }
                    } else {
                        // 全部解析失败时不能静默终结：回退到曲尾重发，渲染层醒来后仍能接上
                        scheduleEndedRetry()
                    }
                }
            }
        }
        return true
    }

    /**
     * 把解析成功的续窗项追加到播放器尾部
     * @param sources - 登记项与已解析地址，按播放顺序排列
     */
    private fun appendResolvedEntries(sources: List<Pair<NativeQueueEntry, String>>) {
        val exo = player ?: return
        if (exo.playbackState == Player.STATE_IDLE) return
        for ((entry, url) in sources) {
            val mediaId = "nq:${extendSerial.incrementAndGet()}:${entry.queueIndex}"
            val metadata = buildPlaybackMetadata(
                JSONObject()
                    .put("mediaId", mediaId)
                    .put("url", url)
                    .put("title", entry.title)
                    .put("artist", entry.artist)
                    .put("album", entry.album)
                    .put("duration", entry.durationMs)
                    .put("coverUrl", entry.coverUrl)
                    .put("trackId", entry.trackId)
                    .put("source", entry.source)
                    .put("lyricKey", entry.trackId)
                    .put("queueIndex", entry.queueIndex),
            )
            exo.addMediaSource(
                ProgressiveMediaSource.Factory(dataSourceFactory(emptyMap())).createMediaSource(
                    MediaItem.Builder()
                        .setUri(resolveUri(url))
                        .setMediaId(mediaId)
                        .setMediaMetadata(metadata)
                        .build(),
                ),
            )
        }
        armedMediaIds = tailIds(exo)
        Log.i(
            "SplayerPlayback",
            "native extend +${sources.size} size=${exo.mediaItemCount} index=${exo.currentMediaItemIndex}",
        )
        if (sources.size >= EXTEND_BATCH) maybeExtendWindow()
    }

    /**
     * 读取当前曲之后各预置项的队列下标
     * @param exo - 播放器
     * @returns 尾部媒体项携带的队列下标集合
     */
    private fun tailQueueIndexes(exo: ExoPlayer): Set<Int> {
        val current = exo.currentMediaItemIndex
        if (current < 0) return emptySet()
        val result = mutableSetOf<Int>()
        for (index in current + 1 until exo.mediaItemCount) {
            val extras = exo.getMediaItemAt(index).mediaMetadata.extras ?: continue
            val queueIndex = extras.getInt(SplayerPlaybackService.EXTRA_QUEUE_INDEX, -1)
            if (queueIndex >= 0) result.add(queueIndex)
        }
        return result
    }

    /**
     * 创建不带头部覆盖的渐进式数据源工厂
     * @param headers - 请求头，本地路径传空表
     * @returns 数据源工厂
     */
    private fun dataSourceFactory(headers: Map<String, String>): DefaultDataSource.Factory {
        val httpFactory = OkHttpDataSource.Factory(httpClient())
            .setDefaultRequestProperties(headers)
        return DefaultDataSource.Factory(this, httpFactory)
    }

    /**
     * 把队列登记与当前下标持久化到文件，进程被杀重启后据此自主续播
     */
    private fun persistNativeQueue() {
        val snapshot = synchronized(nativeQueue) { ArrayList(nativeQueue) }
        val currentIndex = currentQueueIndex
        val level = nativeQueueLevel
        val songLevel = nativeSongLevel
        val position = player?.currentPosition ?: 0L
        extendExecutor.execute {
            runCatching {
                val array = org.json.JSONArray()
                for (entry in snapshot) {
                    array.put(
                        JSONObject()
                            .put("queueIndex", entry.queueIndex)
                            .put("trackId", entry.trackId)
                            .put("source", entry.source)
                            .put("songId", entry.songId)
                            .put("extId", entry.extId)
                            .put("contentId", entry.contentId)
                            .put("mediaMid", entry.mediaMid)
                            .put("albumId", entry.albumId)
                            .put("localPath", entry.localPath)
                            .put("title", entry.title)
                            .put("artist", entry.artist)
                            .put("album", entry.album)
                            .put("durationMs", entry.durationMs)
                            .put("coverUrl", entry.coverUrl),
                    )
                }
                val payload = JSONObject()
                    .put("currentIndex", currentIndex)
                    .put("level", level)
                    .put("songLevel", songLevel)
                    .put("positionMs", position)
                    .put("entries", array)
                val tmp = File(filesDir, "$NATIVE_QUEUE_FILE.tmp")
                tmp.writeText(payload.toString())
                val target = File(filesDir, NATIVE_QUEUE_FILE)
                if (!tmp.renameTo(target)) {
                    target.writeText(payload.toString())
                    tmp.delete()
                }
            }.onFailure { Log.w("SplayerPlayback", "队列登记落盘失败: ${it.message}") }
        }
    }

    /**
     * 从持久化文件恢复队列登记，服务被系统重启后由 restoreFromNativeQueue 续播
     * @returns 是否读到有效登记
     */
    private fun restoreNativeQueue(): Boolean {
        val file = File(filesDir, NATIVE_QUEUE_FILE)
        if (!file.exists()) return false
        return runCatching {
            val payload = JSONObject(file.readText())
            val array = payload.optJSONArray("entries") ?: return false
            nativeQueueLevel = payload.optString("level", "exhigh")
            nativeSongLevel = payload.optString("songLevel", "hq")
            persistedPositionMs = payload.optLong("positionMs", 0L)
            synchronized(nativeQueue) {
                nativeQueue.clear()
                for (index in 0 until array.length()) {
                    val raw = array.optJSONObject(index) ?: continue
                    nativeQueue.add(
                        NativeQueueEntry(
                            queueIndex = raw.optInt("queueIndex", -1),
                            trackId = raw.optString("trackId", ""),
                            source = raw.optString("source", ""),
                            songId = raw.optString("songId", ""),
                            extId = raw.optString("extId", ""),
                            contentId = raw.optString("contentId", ""),
                            mediaMid = raw.optString("mediaMid", ""),
                            albumId = raw.optString("albumId", ""),
                            localPath = raw.optString("localPath", ""),
                            title = raw.optString("title", ""),
                            artist = raw.optString("artist", ""),
                            album = raw.optString("album", ""),
                            durationMs = raw.optLong("durationMs", 0L),
                            coverUrl = raw.optString("coverUrl", ""),
                        ),
                    )
                }
            }
            currentQueueIndex = payload.optInt("currentIndex", -1)
            nativeQueue.isNotEmpty()
        }.getOrElse { Log.w("SplayerPlayback", "队列登记恢复失败: ${it.message}"); false }
    }

    /**
     * 服务被系统重启后按持久化登记自主续播
     *
     * 渲染层不在场也能恢复出声：解析当前曲目地址并 prepare，之后的续窗沿用同一链路
     */
    private fun restoreFromNativeQueue() {
        val entry = nativeQueue.firstOrNull { it.queueIndex == currentQueueIndex } ?: return
        extendExecutor.execute {
            val url = resolveEntryUrl(entry)
            if (url == null) {
                Log.w("SplayerPlayback", "重启续播取址失败 queueIndex=${entry.queueIndex}")
                return@execute
            }
            mainHandler.post {
                val metadata = JSONObject()
                    .put("mediaId", "restore")
                    .put("title", entry.title)
                    .put("artist", entry.artist)
                    .put("album", entry.album)
                    .put("duration", entry.durationMs)
                    .put("coverUrl", entry.coverUrl)
                    .put("trackId", entry.trackId)
                    .put("source", entry.source)
                    .put("lyricKey", entry.trackId)
                    .put("queueIndex", entry.queueIndex)
                prepare(
                    url = url,
                    headers = emptyMap(),
                    token = "restore",
                    autoPlay = true,
                    queueIndex = entry.queueIndex,
                    onReady = { payload ->
                        Log.i("SplayerPlayback", "重启续播就绪 duration=${payload.optDouble("duration", 0.0)}")
                        // 续播从持久化位置接着放，避免重开应用后歌曲从头播
                        if (persistedPositionMs > 0) seekTo(persistedPositionMs)
                    },
                    onFailed = { message ->
                        Log.w("SplayerPlayback", "重启续播失败: $message")
                    },
                    metadataJson = metadata,
                )
            }
        }
    }

    /**
     * 返回预置窗口内每个媒体项实际携带的歌词归属键
     *
     * 沿用的旧媒体项仍保留上一次写入的键，渲染层要按这里返回的键预取时间轴
     * @returns 与播放器尾部顺序一致的曲目标识与实际归属键
     */
    fun windowLyricEntries(): List<Pair<String, String>> {
        val exo = player ?: return emptyList()
        val current = exo.currentMediaItemIndex
        if (current < 0) return emptyList()
        return (current + 1 until exo.mediaItemCount).map { index ->
            val item = exo.getMediaItemAt(index)
            // 根媒体项的 metadata 为空，绕回队首时用它的歌词归属键补上，便于渲染层预取
            val key = itemKeyOf(item.mediaMetadata).ifEmpty {
                if (item.mediaId == rootItemKey) item.mediaId else ""
            }
            item.mediaId to key
        }
    }

    /** 撤销预置的整个窗口，队列变更、单曲循环或随机模式切换时调用 */
    fun clearNextItem() {
        val exo = player ?: return
        loopWindow = false
        applyPlaybackMode()
        clearWindow(exo, false)
        pruneLyricTimelines()
    }

    /**
     * 剪掉当前曲之外的预置项
     * @param exo - 播放器
     * @param keepHistory - 是否保留当前曲之前的已播媒体项，保留时只裁到历史上限
     */
    private fun clearWindow(exo: ExoPlayer, keepHistory: Boolean) {
        val current = exo.currentMediaItemIndex
        if (current < 0) return
        if (current + 1 < exo.mediaItemCount) exo.removeMediaItems(current + 1, exo.mediaItemCount)
        if (keepHistory) {
            // 只保留最近几首已播项，反复预置也不会无界堆积
            val keepFrom = max(0, current - WINDOW_HISTORY_LIMIT)
            if (keepFrom > 0) exo.removeMediaItems(0, keepFrom)
        } else if (current > 0) {
            // 曲尾自行前进留下的旧项要一并剪掉，长队列反复预置避免堆积
            exo.removeMediaItems(0, current)
        }
        armedMediaIds = emptyList()
    }

    /**
     * 读取当前曲之后的曲目标识
     * @param exo - 播放器
     * @returns 仍在队列里的预置窗口，没有当前曲时为空表
     */
    private fun tailIds(exo: ExoPlayer): List<String> {
        val current = exo.currentMediaItemIndex
        if (current < 0) return emptyList()
        return (current + 1 until exo.mediaItemCount).map { exo.getMediaItemAt(it).mediaId }
    }

    /**
     * 读取从当前曲之后绕回队首的曲目标识
     *
     * 窗口循环时播放器会从最后一项回到第一项，只有按这个顺序比对才能判断队列是否已
     * 覆盖完整一轮，避免每次切歌都重建队列
     * @param exo - 播放器
     * @returns 绕回顺序的曲目标识列表
     */
    private fun ringIds(exo: ExoPlayer): List<String> {
        val current = exo.currentMediaItemIndex
        if (current < 0) return emptyList()
        val after = (current + 1 until exo.mediaItemCount).map { exo.getMediaItemAt(it).mediaId }
        val before = (0 until current).map { exo.getMediaItemAt(it).mediaId }
        return after + before
    }

    /**
     * 判断已有尾部是否为目标窗口的前缀
     * @param existing - 队列里现有的尾部标识
     * @param desired - 目标窗口标识
     * @returns 只差后面几首时为 true
     */
    private fun isPrefix(existing: List<String>, desired: List<String>): Boolean =
        existing.size <= desired.size && existing == desired.take(existing.size)

    /**
     * 把一首预置曲目变成可播放的媒体源
     * @param item - 预置窗口里的曲目
     * @returns 渐进式媒体源
     */
    private fun sourceOf(item: NextWindowItem): ProgressiveMediaSource {
        val httpFactory = OkHttpDataSource.Factory(httpClient())
            .setDefaultRequestProperties(item.headers)
        val dataSource = DefaultDataSource.Factory(this, httpFactory)
        // 渲染层常常还不知道下一首的时长，借用当前曲时长占位，就绪后会由 syncSessionDuration 校准
        val mediaItem = MediaItem.Builder()
            .setUri(resolveUri(item.url))
            .setMediaId(item.mediaId)
            .setMediaMetadata(withDurationFallback(item.metadata, baseMetadata.durationMs))
            .build()
        return ProgressiveMediaSource.Factory(dataSource).createMediaSource(mediaItem)
    }

    /** 把单曲循环与窗口循环落到播放器上，两者互斥 */
    private fun applyPlaybackMode() {
        val exo = player ?: return
        exo.repeatMode = when {
            repeatOne -> Player.REPEAT_MODE_ONE
            loopWindow -> Player.REPEAT_MODE_ALL
            else -> Player.REPEAT_MODE_OFF
        }
    }

    /**
     * 同步循环模式
     *
     * 只有单曲循环交给播放器，顺序与随机仍由渲染层预置窗口来裁决：
     * 随机模式的后续曲目只有渲染层算得出来，交给 REPEAT_MODE_ALL 会按队列顺序播
     * @param mode - `one` 表示单曲循环，其余按顺序播放
     */
    fun setRepeatMode(mode: String) {
        repeatOne = mode == "one"
        repeatList = mode == "list"
        applyPlaybackMode()
    }

    /**
     * 取消进行中的淡入淡出
     * @param restoreVolume - true 时把瞬时音量交还给用户音量，false 时留在当前音量供反向续接
     */
    private fun cancelFade(restoreVolume: Boolean = true) {
        val runnable = fadeRunnable ?: return
        mainHandler.removeCallbacks(runnable)
        fadeRunnable = null
        fadeTarget = 0f
        if (restoreVolume) player?.volume = userVolume
    }

    /**
     * 用约 12ms 一步的线性曲线把播放器音量推到目标值
     *
     * 不用阻塞 sleep，也不把动画跑在播放器线程上：每一步都只是一次 setVolume，
     * 期间任何播放事件都能在下一步之前把它取消掉
     * @param to - 目标音量，等于用户音量时是淡入，0 时是淡出
     * @param durationMs - 动画时长，0 或距离为 0 时直接跳到目标
     * @param onDone - 动画自然走完后的收尾，被打断时不执行
     */
    private fun startFade(to: Float, durationMs: Long, onDone: () -> Unit = {}) {
        val exo = player ?: return
        val from = exo.volume.coerceIn(0f, 1f)
        val target = to.coerceIn(0f, 1f)
        cancelFade(restoreVolume = false)
        fadeTarget = target
        val steps = if (durationMs <= 0L) 0 else max(1, (durationMs / FADE_STEP_MS).toInt())
        if (steps == 0 || from == target) {
            exo.volume = target
            fadeTarget = 0f
            onDone()
            return
        }
        val delta = (target - from) / steps
        var index = 0
        val runnable = object : Runnable {
            override fun run() {
                val current = player
                if (current == null) {
                    fadeRunnable = null
                    fadeTarget = 0f
                    return
                }
                index++
                val last = index >= steps
                current.volume = if (last) target else (from + delta * index).coerceIn(0f, 1f)
                if (!last) {
                    mainHandler.postDelayed(this, FADE_STEP_MS)
                    return
                }
                fadeRunnable = null
                fadeTarget = 0f
                onDone()
            }
        }
        fadeRunnable = runnable
        mainHandler.postDelayed(runnable, FADE_STEP_MS)
    }

    /**
     * 设置音量
     *
     * 用户音量与瞬时音量分开：这里记下目标值并立即落到播放器上，进行中的淡入淡出让位，避免把用户调好的音量冲掉
     * @param volume - 0..1 的线性音量
     */
    fun setVolume(volume: Float) {
        userVolume = volume.coerceIn(0f, 1f)
        val exo = player ?: return
        val pausePending = fadeRunnable != null && fadeTarget == 0f
        cancelFade()
        fadeInPending = false
        exo.volume = userVolume
        // 用户先点了暂停又去调音量时，这次暂停不能因为动画被打断而丢掉
        if (pausePending) exo.pause()
    }

    /**
     * 实时设置速度、独立移调与同步模式
     *
     * ExoPlayer 的 PlaybackParameters 分别控制时间倍率与音调因子，保持音调同步时按半音换算，关闭同步时音调随速度变化
     * @param speed - 0.5..2 的播放倍率
     * @param semitones - -12..12 的整数半音偏移
     * @param pitchSync - true 时按半音独立移调，false 时随速度磁带变调
     * @returns 包含实际播放参数的状态快照
     */
    fun setPlaybackParameters(speed: Float, semitones: Float, pitchSync: Boolean): JSObject {
        AudioTuningPolicy.validatePlayback(speed, semitones)
        val exo = player ?: throw IllegalStateException("播放器尚未初始化")
        val pitch = AudioTuningPolicy.pitchFactor(speed, semitones.toInt(), pitchSync)
        runCatching { exo.setPlaybackParameters(PlaybackParameters(speed, pitch)) }.getOrElse {
            throw IllegalStateException("设置播放参数失败", it)
        }
        val actual = exo.playbackParameters
        check(kotlin.math.abs(actual.speed - speed) < 0.001f && kotlin.math.abs(actual.pitch - pitch) < 0.001f) {
            "设备未接受播放参数"
        }
        pitchSemitones = semitones.toInt()
        this.pitchSync = pitchSync
        return statusSnapshot()
    }

    /**
     * 生成状态快照
     * @returns 与 `NativePlayerStatus` 对应的对象
     */
    fun statusSnapshot(): JSObject {
        val exo = player
        val payload = JSObject()
        payload.put("state", if (exo == null) "idle" else stateOf(exo))
        payload.put("position", exo?.currentPosition ?: 0L)
        payload.put("duration", max(0L, exo?.duration ?: 0L))
        // 瞬时音量在淡入淡出期间会被临时压低，对外只报用户音量，避免渲染层把半截音量当成新设置
        payload.put("volume", userVolume.toDouble())
        payload.put("token", currentToken)
        payload.put("emittedAt", System.currentTimeMillis())
        payload.put("itemKey", currentItemKey)
        payload.put("queueIndex", currentQueueIndex)
        payload.put("currentTrackId", currentTrackId)
        payload.put("currentMediaId", exo?.currentMediaItem?.mediaId.orEmpty())
        payload.put("armedMediaIds", JSArray(armedMediaIds))
        payload.put("playbackSpeed", exo?.playbackParameters?.speed?.toDouble() ?: 1.0)
        payload.put("effectivePitch", exo?.playbackParameters?.pitch?.toDouble() ?: 1.0)
        payload.put("pitchSemitones", pitchSemitones)
        payload.put("pitchSync", pitchSync)
        payload.put("equalizerRequested", equalizerEnabled)
        payload.put("equalizerActive", equalizerActive)
        val appliedBands = if (equalizerAppliedBands.isNotEmpty()) equalizerAppliedBands else equalizerBands
        payload.put("equalizerBands", JSArray(appliedBands.toList()))
        payload.put("equalizerPreamp", equalizerPreamp.toDouble())
        equalizer?.let { meter ->
            val caps = JSObject()
            val range = meter.bandLevelRange
            caps.put("bandCount", meter.numberOfBands.toInt())
            caps.put("minGainDb", range[0] / 100.0)
            caps.put("maxGainDb", range[1] / 100.0)
            caps.put("preampMinDb", AudioTuningPolicy.MIN_PREAMP_DB.toDouble())
            caps.put("preampMaxDb", AudioTuningPolicy.MAX_PREAMP_DB.toDouble())
            val centers = JSArray()
            for (index in 0 until meter.numberOfBands.toInt()) centers.put(meter.getCenterFreq(index.toShort()) / 1000.0)
            caps.put("centerFrequenciesHz", centers)
            payload.put("equalizerCapabilities", caps)
        }
        return payload
    }

    /**
     * 读取当前播放位置与状态
     *
     * 悬浮歌词在渲染层停推时用它自校准锚点：后台限流会打断重锚，
     * 这期间的位置只能从这里取
     * @returns 位置、是否正在播放与播放速度，播放器尚未创建时为 null
     */
    fun playbackSample(): PlaybackSample? {
        val exo = player ?: return null
        return PlaybackSample(exo.currentPosition, exo.isPlaying, exo.playbackParameters.speed)
    }

    /**
     * 读取当前媒体项的归属快照
     * @returns 歌词键与曲目 id，尚未开始装载时为 null
     */
    internal fun playbackItemSnapshot(): PlaybackItemSnapshot? {
        if (currentItemKey.isEmpty()) return null
        return PlaybackItemSnapshot(currentItemKey, currentTrackId)
    }

    /**
     * 开关频谱推送
     * @param enabled - true 时创建采集器，false 时释放
     */
    fun setFftEnabled(enabled: Boolean) {
        if (!enabled) {
            releaseVisualizer()
            return
        }
        val exo = player ?: return
        if (visualizer != null) return
        val sessionId = exo.audioSessionId
        if (sessionId == C.AUDIO_SESSION_ID_UNSET) {
            mainHandler.postDelayed({ setFftEnabled(true) }, POSITION_INTERVAL_MS)
            return
        }
        val meter = runCatching { Visualizer(sessionId) }.getOrNull()
        if (meter == null) {
            // 输出设备切换后音频会话可能已不可挂载效果器，构造或初始化失败不应让进程崩溃
            Log.w("SplayerPlaybackService", "频谱采集器创建失败，已跳过")
            return
        }
        val configured = runCatching {
            meter.captureSize = Visualizer.getCaptureSizeRange()[1]
            meter.setDataCaptureListener(
                object : Visualizer.OnDataCaptureListener {
                    override fun onWaveFormDataCapture(
                        visualizer: Visualizer?,
                        waveform: ByteArray?,
                        samplingRate: Int,
                    ) {
                        if (waveform == null) return
                        val spectrum = spectrumOf(waveform)
                        val payload = JSObject()
                        payload.put("ldata", spectrum)
                        payload.put("rdata", spectrum)
                        SplayerPlayerBridge.emit("fftData", payload)
                    }

                    override fun onFftDataCapture(
                        visualizer: Visualizer?,
                        fft: ByteArray?,
                        samplingRate: Int,
                    ) = Unit
                },
                Visualizer.getMaxCaptureRate() / 2,
                true,
                false,
            )
            meter.enabled = true
        }
        if (configured.isFailure) {
            runCatching { meter.release() }
            Log.w("SplayerPlaybackService", "频谱采集器初始化失败，已跳过", configured.exceptionOrNull())
            return
        }
        visualizer = meter
    }

    /**
     * 实时下发均衡器设置并返回实际生效状态
     *
     * 音频会话尚未就绪时只保存待应用配置并如实报告未生效；就绪后应用失败会抛出给调用方并释放失效效果器
     * @param enabled - 是否启用均衡
     * @param bands - 请求频段增益 dB，应用时映射并裁剪到设备范围
     * @param preamp - 前置增益 dB，仅支持 0..12
     * @returns 应用后的状态快照
     */
    fun applyEqualizer(enabled: Boolean, bands: FloatArray, preamp: Float): JSObject {
        AudioTuningPolicy.validateEqualizerRequest(bands, preamp)
        val exo = player
        val sessionId = exo?.audioSessionId ?: C.AUDIO_SESSION_ID_UNSET
        if (exo == null || sessionId == C.AUDIO_SESSION_ID_UNSET) {
            releaseEqualizer()
            equalizerEnabled = enabled
            equalizerBands = bands.copyOf()
            equalizerPreamp = preamp
            return statusSnapshot()
        }
        // 音频会话随播放器重建而变化，挂在旧会话上的效果器已失效，必须释放后重建
        if (equalizer != null && equalizerSessionId != sessionId) releaseEqualizer()
        val applied = runCatching { applyEqualizerOnSession(sessionId, enabled, bands, preamp) }
        if (applied.isFailure) {
            // 系统剥离 AudioEffect 后读参数可能抛异常，释放失效句柄并让调用方保留上次成功的缓存
            releaseEqualizer()
            throw IllegalStateException(applied.exceptionOrNull()?.message ?: "均衡器应用失败", applied.exceptionOrNull())
        }
        equalizerEnabled = enabled
        equalizerBands = bands.copyOf()
        equalizerPreamp = preamp
        return statusSnapshot()
    }

    /**
     * 在指定音频会话上写入均衡参数
     * @param sessionId - 音频会话标识
     * @param enabled - 是否启用均衡
     * @param bands - 频段增益，单位 dB
     * @param preamp - 前置增益，单位 dB
     */
    private fun applyEqualizerOnSession(
        sessionId: Int,
        enabled: Boolean,
        bands: FloatArray,
        preamp: Float,
    ) {
        val meter = equalizer ?: Equalizer(0, sessionId).also {
            equalizer = it
            equalizerSessionId = sessionId
        }
        val range = meter.bandLevelRange
        val minLevel = range[0].toInt()
        val maxLevel = range[1].toInt()
        val count = meter.numberOfBands.toInt()
        check(count > 0 && count <= AudioTuningPolicy.MAX_BANDS) { "设备均衡器频段数量无效" }
        val centers = DoubleArray(count) { index -> meter.getCenterFreq(index.toShort()) / 1000.0 }
        val minDb = minLevel / 100f
        val maxDb = maxLevel / 100f
        val mapped = AudioTuningPolicy.mapBandGains(bands, centers, minDb, maxDb)
        for (index in 0 until count) {
            val level = (mapped[index] * 100).toInt().coerceIn(minLevel, maxLevel)
            meter.setBandLevel(index.toShort(), level.toShort())
            check(kotlin.math.abs(meter.getBandLevel(index.toShort()).toInt() - level) <= 1) { "系统均衡器未接受频段增益" }
        }

        loudness?.release()
        loudness = null
        val targetGain = (preamp * 100).toInt()
        if (enabled && targetGain > 0) {
            val gain = runCatching { LoudnessEnhancer(sessionId) }.getOrElse {
                throw IllegalStateException("当前输出不支持前置增益", it)
            }
            loudness = gain
            gain.setTargetGain(targetGain)
            check(kotlin.math.abs(gain.targetGain - targetGain) <= 1) { "系统未接受前置增益" }
            gain.enabled = true
        }

        val active = enabled && count > 0
        meter.enabled = active
        check(meter.enabled == active) { "系统均衡器未能切换启用状态" }
        equalizerActive = active
        equalizerAppliedBands = mapped
    }

    /**
     * 在播放就绪或播放器重建后重试待应用的均衡器配置
     *
     * 自动恢复失败只记录日志，状态快照保持未激活，下一次用户调整会明确返回失败
     */
    private fun ensureEqualizerApplied() {
        if (equalizerBands.isEmpty() || equalizerActive && equalizerEnabled) return
        val exo = player ?: return
        if (exo.audioSessionId == C.AUDIO_SESSION_ID_UNSET) return
        val applied = runCatching { applyEqualizer(equalizerEnabled, equalizerBands, equalizerPreamp) }
        if (applied.isFailure) {
            Log.w("SplayerPlaybackService", "恢复均衡器失败，状态保持未激活", applied.exceptionOrNull())
        }
    }

    /**
     * 更新通知栏元数据
     *
     * 只把元数据推给会话替身，真播放器的媒体项与播放位置都不动，因此刷新标题不会打断音频；
     * 曲目 id 与来源由渲染层写在元数据 extras 里带过来，供通知栏收藏使用
     * @param metadata - 曲目元数据
     * @param liked - 当前曲目是否已收藏
     */
    fun applyNowPlaying(metadata: MediaMetadata, liked: Boolean) {
        baseMetadata = metadata
        val trackId = trackIdOf(metadata)
        val source = sourceOf(metadata)
        currentTrackId = trackId
        currentSource = source
        if (rootItemKey.isNotEmpty() && currentItemKey == rootItemKey && trackId.isNotEmpty()) {
            rootMetadata = metadata
            rootTrackId = trackId
            rootSource = source
        }
        val revision = metadata.extras?.getLong(EXTRA_LIKED_REVISION) ?: 0L
        val displayed = NativeLikeStore.sync(
            applicationContext,
            currentTrackId,
            currentSource,
            liked,
            revision,
        )
        likedCurrent = displayed
        syncTimelineLyricAt(player?.currentPosition ?: 0L)
        pushSessionMetadata()
        session?.setMediaButtonPreferences(buildMediaButtons(displayed))
    }

    /**
     * 翻转当前曲目的收藏
     *
     * 渲染层在后台可能被系统冻结，甚至随应用被划掉而消失，只把指令抛回 WebView 会一直排队到
     * 应用重新打开才生效。本地曲目没有网络依赖，这里直接翻转并有原生存储落盘，等渲染层醒来取走；
     * 在线曲目拿不到原生登录态，按钮保持原状，指令照旧交回渲染层
     * @returns 原生是否已自行完成翻转，为 false 时需要渲染层接手
     */
    fun toggleLikeFromNotification(): Boolean {
        val trackId = currentTrackId
        if (trackId.isEmpty()) {
            Log.i(TAG_SERVICE, "收藏缺少曲目身份 source=$currentSource")
            return false
        }
        val change = NativeLikeStore.toggle(
            applicationContext,
            trackId,
            currentSource,
            likedCurrent,
            java.util.UUID.randomUUID().toString(),
        ) ?: return false
        val next = change.liked
        likedCurrent = next
        session?.setMediaButtonPreferences(buildMediaButtons(next))
        refreshNotification()
        val payload = JSObject()
        payload.put("trackId", trackId)
        payload.put("source", currentSource)
        payload.put("requestId", change.requestId)
        payload.put("liked", next)
        // 渲染层可能被冻结或已经消失，投递失败时持久意图仍留给恢复流程重放
        runCatching { SplayerPlayerBridge.emit("likeChanged", payload) }
        return true
    }

    /**
     * 读取元数据里携带的曲目 id
     * @param metadata - 曲目元数据
     * @returns 曲目 id，元数据没带时为空串
     */
    private fun trackIdOf(metadata: MediaMetadata): String =
        metadata.extras?.getString(EXTRA_TRACK_ID).orEmpty()

    /**
     * 用权威结果刷新当前曲的收藏显示
     * @param liked - 渲染层确认或回滚后的状态
     */
    fun refreshFavoriteDisplay(liked: Boolean) {
        likedCurrent = liked
        session?.setMediaButtonPreferences(buildMediaButtons(liked))
        refreshNotification()
    }

    /**
     * 读取元数据里携带的曲目来源
     * @param metadata - 曲目元数据
     * @returns 来源标识，元数据没带时为空串
     */
    private fun sourceOf(metadata: MediaMetadata): String =
        metadata.extras?.getString(EXTRA_SOURCE).orEmpty()

    /**
     * 更新通知栏展示的歌词行
     *
     * 渲染层只在歌词行变化时推送，这里再比较一次文本并合并 500ms 内的多次调用，
     * 避免逐字歌词把通知反复重建
     * @param line - 当前歌词行，空串表示无歌词
     * @param next - 紧随其后的歌词行，无歌词时为空串
     * @param asTitle - 是否把歌词行当作标题，曲名与歌手移到副标题
     */
    fun updateNotificationLyric(line: String, next: String, asTitle: Boolean) {
        val trimmed = line.trim().let { text ->
            if (text.length > LYRIC_TEXT_LIMIT) "${text.take(LYRIC_TEXT_LIMIT)}…" else text
        }
        val nextTrimmed = next.trim()
        if (trimmed == lyricLine && nextTrimmed == lyricNextLine && asTitle == lyricAsTitle) return
        // 旧通道按手动歌词处理，先撤掉当前项的时间轴，避免播放推进把手动文字顶掉
        lyricTimelines.remove(currentItemKey)
        lyricLine = trimmed
        lyricNextLine = nextTrimmed
        lyricAsTitle = asTitle
        pushSessionMetadata()
    }

    /**
     * 下发某个播放项的完整歌词时间轴
     *
     * 渲染层只负责把整首歌的歌词与时间点交过来，后台播放时由原生按播放位置与偏移自己推进，
     * 页面冻结不再影响通知栏歌词；时间轴按规范曲目身份索引，迟到的旧窗口项推送直接丢弃
     * @param itemKey - 播放项身份：装载批次的 token，或窗口项的规范曲目身份
     * @param marks - 按时间排序的歌词行，空表表示该曲没有歌词
     * @param offsetMs - 歌词偏移，与播放位置相加后再取行
     * @param asTitle - 通知栏歌词开关，关闭时清空所有时间轴并立刻回到纯歌曲信息
     * @param showTranslation - 是否优先展示翻译歌词，缺失译文时回退原文
     */
    fun updateNotificationLyricTimeline(
        itemKey: String,
        marks: List<NotificationLyricMark>,
        offsetMs: Long,
        asTitle: Boolean,
        showTranslation: Boolean,
    ) {
        if (!asTitle) {
            lyricTimelines.clear()
        } else if (itemKey.isNotEmpty()) {
            // 既不是当前项也不在当前 Exo 队列里的迟到时间轴不再接收，避免旧项占住淘汰名额
            if (!isKnownLyricKey(itemKey)) return
            if (marks.isEmpty()) {
                lyricTimelines.remove(itemKey)
            } else {
                lyricTimelines[itemKey] =
                    NotificationLyricTimeline(marks, offsetMs, showTranslation)
                trimLyricTimelines()
            }
        }
        lyricAsTitle = asTitle
        // 开关、偏移或当前项的时间轴变了：按同一时间轴重算当前行，文字有变才换会话替身
        if (resetLyricFromTimeline()) pushSessionMetadata()
    }

    /**
     * 判断歌词归属键是否属于当前项或仍留在播放器尾部窗口
     * @param key - 歌词归属键
     * @returns 仍在当前播放计划内时为 true
     */
    private fun isKnownLyricKey(key: String): Boolean {
        if (key == currentItemKey || key == rootItemKey) return true
        val exo = player ?: return false
        val current = exo.currentMediaItemIndex
        if (current < 0) return false
        return (current + 1 until exo.mediaItemCount).any { index ->
            itemKeyOf(exo.getMediaItemAt(index).mediaMetadata) == key
        }
    }

    /**
     * 播放推进时按时间轴更新歌词字段
     * @param positionMs - 播放器当前位置
     * @returns 展示字段是否变化
     */
    private fun syncTimelineLyricAt(positionMs: Long): Boolean {
        if (!lyricAsTitle) return false
        val timeline = lyricTimelines[currentItemKey] ?: return false
        val lines = notificationLyricLinesAt(timeline, positionMs)
        if (lines.line == lyricLine && lines.next == lyricNextLine) return false
        lyricLine = lines.line
        lyricNextLine = lines.next
        return true
    }

    /**
     * 时间轴、归属或开关变化后让展示字段与时间轴保持一致
     * @returns 展示字段是否变化；没有时间轴时清空为纯歌曲信息
     */
    private fun resetLyricFromTimeline(): Boolean {
        val lines = if (lyricAsTitle) {
            lyricTimelines[currentItemKey]?.let {
                notificationLyricLinesAt(it, player?.currentPosition ?: 0L)
            }
        } else {
            null
        }
        val line = lines?.line.orEmpty()
        val next = lines?.next.orEmpty()
        if (line == lyricLine && next == lyricNextLine) return false
        lyricLine = line
        lyricNextLine = next
        return true
    }

    /**
     * 时间轴份数超出上限时淘汰最早的条目，当前项永不淘汰
     */
    private fun trimLyricTimelines() {
        if (lyricTimelines.size <= MAX_LYRIC_TIMELINES) return
        val iterator = lyricTimelines.keys.iterator()
        while (lyricTimelines.size > MAX_LYRIC_TIMELINES && iterator.hasNext()) {
            val key = iterator.next()
            if (key == currentItemKey) continue
            iterator.remove()
        }
    }

    /**
     * 只保留当前项与播放器里仍存在的队列项对应的时间轴
     */
    private fun pruneLyricTimelines() {
        val exo = player ?: return
        val keep = HashSet<String>()
        keep.add(currentItemKey)
        keep.add(rootItemKey)
        for (index in 0 until exo.mediaItemCount) {
            val item = exo.getMediaItemAt(index)
            // 只有窗口项携带的键才是可下发的真实归属键，已装载项的批次 token 不参与预取映射
            val key = itemKeyOf(item.mediaMetadata)
            if (key.isNotEmpty()) keep.add(key)
        }
        lyricTimelines.keys.retainAll(keep)
    }

    /**
     * 读取元数据里携带的播放项歌词归属键
     * @param metadata - 曲目元数据
     * @returns 归属键，没有携带时为空串
     */
    private fun itemKeyOf(metadata: MediaMetadata): String =
        metadata.extras?.getString(EXTRA_ITEM_KEY).orEmpty()

    /**
     * 读取媒体项在队列里的下标
     * @param metadata - 媒体项元数据
     * @returns 队列下标，旧版本或根媒体项没有携带时为 -1
     */
    private fun queueIndexOf(metadata: MediaMetadata): Int =
        metadata.extras?.getInt(EXTRA_QUEUE_INDEX, -1) ?: -1

    /**
     * 元数据缺时长时补一份，系统媒体卡片的进度条读的就是 DURATION
     *
     * 渲染层拿不到时长时传 0，MediaMetadata 里就没有 DURATION 键，卡片会直接丢掉进度条。
     * 这里只在缺失时补，已有值一律不覆盖
     * @param metadata - 待下发的元数据
     * @param fallbackMs - 优先使用的兜底时长，为空表示改用播放器当前时长
     * @returns 补全时长后的元数据，无从补起时原样返回
     */
    private fun withDurationFallback(metadata: MediaMetadata, fallbackMs: Long? = null): MediaMetadata {
        if ((metadata.durationMs ?: 0L) > 0) return metadata
        val duration = fallbackMs?.takeIf { it > 0 } ?: player?.duration ?: 0L
        if (duration <= 0) return metadata
        return metadata.buildUpon().setDurationMs(duration).build()
    }

    /**
     * 就绪后把会话元数据的时长校准成播放器真值
     *
     * 预置项只能借用上一首的时长，本地文件也可能完全没有时长；就绪后 exo.duration 才准确，
     * 这时回写一次，卡片进度条的最大值才和实际播放长度一致
     */
    private fun syncSessionDuration() {
        val exo = player ?: return
        val duration = exo.duration
        if (duration <= 0 || baseMetadata.durationMs == duration) return
        baseMetadata = baseMetadata.buildUpon().setDurationMs(duration).build()
        pushSessionMetadata()
    }

    /**
     * 按歌词展示模式派生元数据，系统媒体卡片的标题与歌手读的就是这里
     *
     * 歌词标题模式把歌词放进标题，普通模式保留歌曲标题、把歌词接在歌手行末尾，
     * 两种模式都产出与原始元数据不同的结果，更新歌词后才能借元数据变化触发通知刷新
     * @param metadata - 曲目原始元数据
     * @returns 带歌词的派生元数据，没有歌词时原样返回
     */
    private fun withLyricTitle(metadata: MediaMetadata): MediaMetadata {
        val texts = resolveNotificationLyricTexts(
            metadata.title?.toString().orEmpty(),
            metadata.artist?.toString().orEmpty(),
            notificationLyric,
            lyricAsTitle,
        ) ?: return metadata
        val builder = metadata.buildUpon().setTitle(texts.title)
        if (texts.artist.isNotEmpty()) builder.setArtist(texts.artist)
        return builder.build()
    }

    /**
     * 把系统上/下一首转发给渲染层
     *
     * 播放器只有一个媒体项，系统按钮走 seekToNext/PreviousMediaItem 不会真的换歌，
     * 统一转成自定义会话指令，由渲染层按队列真值切歌
     * @param action - 自定义会话指令名
     */
    private fun dispatchSkip(action: String) {
        val current = session ?: return
        val command = SessionCommand(action, Bundle.EMPTY)
        for (controller in current.connectedControllers) {
            current.sendCustomCommand(controller, command, Bundle.EMPTY)
        }
    }

    /**
     * 把当前曲目与歌词状态推给会话替身
     *
     * Android 11 起系统媒体卡片由 SystemUI 自绘，标题只取自 MediaSession 的元数据，
     * 改通知栏 RemoteViews 不会影响卡片。给会话换一个新的替身会让 Media3 重新读一遍
     * 元数据并推给 SystemUI，而真播放器的媒体项与播放位置都没动，音频不会中断
     * @param force - 元数据没变也换替身，让会话把整份状态与元数据重发一遍，只在冻结恢复等兜底路径使用
     */
    private fun pushSessionMetadata(force: Boolean = false) {
        val exo = player ?: return
        val desired = withLyricTitle(withDurationFallback(baseMetadata))
        // 同一个替身实例会被 setPlayer 忽略，元数据没变时也不必制造多余回放
        if (!force && desired == sessionMetadata) return
        sessionMetadata = desired
        session?.setPlayer(LyricTitlePlayer(exo, desired, ::dispatchSkip))
        // 换替身只重发元数据、不等同于通知重建；强制重发由调用方紧接着统一重建
        if (!force) refreshNotification()
    }

    /**
     * 构造通知栏按钮
     *
     * 上一首、下一首、收藏走自定义会话指令：队列真值在渲染层，播放器只有一个媒体项，
     * 用播放器指令会被判定为不可用而隐藏；四个按钮始终保留，能否切歌由渲染层裁决
     * 上/下一首不自己做按钮：MediaButtonPreferences 一旦占住 SLOT_BACK/SLOT_FORWARD，
     * Media3 会清掉 PlaybackStateCompat 的 SKIP 位，SystemUI 就退回快进/快退的双三角，
     * 交给系统标准指令后图标是单三角，点击由 LyricTitlePlayer 转发成会话指令回渲染层
     * @param liked - 当前曲目是否已收藏
     * @returns 供会话使用的按钮列表
     */
    private fun buildMediaButtons(liked: Boolean): List<CommandButton> = listOf(
        CommandButton.Builder(
            if (liked) CommandButton.ICON_HEART_FILLED else CommandButton.ICON_HEART_UNFILLED,
        )
            .setSessionCommand(SessionCommand(ACTION_TOGGLE_LIKE, Bundle.EMPTY))
            .setSlots(CommandButton.SLOT_OVERFLOW)
            .setDisplayName(
                getString(
                    if (liked) R.string.notification_action_unlike
                    else R.string.notification_action_like,
                ),
            )
            .build(),
    )

    /**
     * 解析 WebView 侧传入的地址
     *
     * Capacitor 把本地文件包装成 `https://localhost/_capacitor_file_/...`，
     * ExoPlayer 无法经本地服务访问，需要还原成 file 或 content 协议
     * @param raw - 渲染层传入的地址
     * @returns 原生可直接打开的 Uri
     */
    private fun resolveUri(raw: String): Uri = resolveCompatUri(raw)

    /**
     * 复用一份 OkHttp 客户端，跟随媒体数据传输
     * @returns OkHttp 客户端
     */
    private fun httpClient(): OkHttpClient = OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    /**
     * 把播放器状态翻译成渲染层的状态名
     * @param exo - 播放器
     * @returns `NativePlaybackState` 取值
     */
    private fun stateOf(exo: Player): String = when (exo.playbackState) {
        Player.STATE_IDLE -> "idle"
        Player.STATE_BUFFERING -> "buffering"
        Player.STATE_READY -> if (exo.isPlaying) "playing" else "paused"
        Player.STATE_ENDED -> "stopped"
        else -> "idle"
    }

    /** 推送一次状态事件 */
    private fun emitStateChanged() {
        SplayerPlayerBridge.emit("stateChanged", statusSnapshot())
    }

    /**
     * 原生自行切歌后把新曲目回写渲染层
     *
     * 渲染层被系统冻结时队列推进只能由这里代跑一格：事件带回 mediaId，渲染层醒来后
     * 按它校正 playIndex，因此这里只上报状态，不能再触发一次切歌
     * @param mediaItem - 新的当前媒体项
     * @param reason - 切换原因，REPEAT 表示单曲循环重放同一首
     */
    private fun handleMediaItemTransition(mediaItem: MediaItem, reason: Int) {
        val exo = player ?: return
        Log.i(
            "SplayerPlayback",
            "advance reason=$reason mediaId=${mediaItem.mediaId} index=${exo.currentMediaItemIndex}/${exo.mediaItemCount} armed=$armedMediaIds",
        )
        Log.i("SplayerSkip", "skip via transition mediaId=${mediaItem.mediaId}")
        // 曲目已经换了，上一首还在跑的淡入淡出必须作废，否则收尾回调会把新曲的音量改掉
        fadeInPending = false
        cancelFade()
        // 归属键与下标都不能区分重复曲目；用切换前后的具体队列位置判断是否跨了媒体项
        val incomingKey = itemKeyOf(mediaItem.mediaMetadata).ifEmpty { mediaItem.mediaId }
        val currentIndex = exo.currentMediaItemIndex
        val wrapped = isRepeatWrap(reason, lastObservedItemIndex, currentIndex)
        lastObservedItemIndex = currentIndex
        // 曲尾自行前进会把已播媒体项留在队列里，非窗口循环时裁到历史上限，
        // 通知栏上一首才有原生可回退的媒体项，且播放列表不会随时间无界增长
        if (!loopWindow) {
            val trimCount = currentIndex - WINDOW_HISTORY_LIMIT
            if (trimCount > 0) {
                exo.removeMediaItems(0, trimCount)
                lastObservedItemIndex = currentIndex - trimCount
            }
        }
        lastPlayedMediaId = mediaItem.mediaId
        armedMediaIds = tailIds(exo)
        currentToken = mediaItem.mediaId
        // 根媒体项的 metadata 为空，绕回时用装载时记录的队列下标；窗口项自带下标
        currentQueueIndex = if (mediaItem.mediaId == rootItemKey) {
            rootQueueIndex
        } else {
            queueIndexOf(mediaItem.mediaMetadata)
        }
        // 窗口项带自己的歌词归属键；已装载项没有键时用批次 token，重复曲目的窗口项各有各的键
        currentItemKey = incomingKey
        pruneLyricTimelines()
        // 换曲立刻清掉上一首的歌词，等渲染层推送新歌词后再显示
        lyricLine = ""
        lyricNextLine = ""
        val isRootItem = mediaItem.mediaId == rootItemKey
        baseMetadata = if (isRootItem && rootMetadata !== MediaMetadata.EMPTY) {
            rootMetadata
        } else {
            mediaItem.mediaMetadata
        }
        currentTrackId = if (isRootItem && rootTrackId.isNotEmpty()) {
            rootTrackId
        } else {
            trackIdOf(baseMetadata)
        }
        currentSource = if (isRootItem && rootSource.isNotEmpty()) {
            rootSource
        } else {
            sourceOf(baseMetadata)
        }
        likedCurrent = NativeLikeStore.displayed(
            applicationContext,
            currentTrackId,
            currentSource,
            false,
        )
        // 已预置时间轴的窗口项切进来立刻派生歌词，没有预置时留空等渲染层补发
        resetLyricFromTimeline()
        SplayerPlayerBridge.notifyPlaybackItemChanged()
        pushSessionMetadata()
        val payload = JSObject()
        payload.put("mediaId", mediaItem.mediaId)
        payload.put(
            "reason",
            when {
                wrapped -> "auto"
                reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT -> "repeat"
                reason == Player.MEDIA_ITEM_TRANSITION_REASON_SEEK -> "seek"
                else -> "auto"
            },
        )
        payload.put("token", currentToken)
        payload.put("itemKey", currentItemKey)
        payload.put("queueIndex", currentQueueIndex)
        payload.put("trackId", currentTrackId)
        SplayerPlayerBridge.emit("trackAdvanced", payload)
        session?.setMediaButtonPreferences(buildMediaButtons(likedCurrent))
        emitStateChanged()
        mainHandler.removeCallbacks(positionTask)
        if (exo.isPlaying) mainHandler.postDelayed(positionTask, POSITION_INTERVAL_MS)
        if (!loopWindow) maybeExtendWindow()
        persistNativeQueue()
    }

    /** 就绪后把时长与格式回给渲染层 */
    private fun resolvePrepared() {
        val callback = onPrepared ?: return
        clearPrepared()
        val exo = player ?: return
        val payload = JSObject()
        payload.put("duration", max(0L, exo.duration))
        describeFormat(exo)?.let { format ->
            payload.put("format", format.first)
            payload.put("sampleRate", format.second)
        }
        callback(payload)
    }

    /**
     * 载入失败时回传错误
     * @param message - 错误描述
     */
    private fun failPrepared(message: String) {
        val callback = onPrepareFailed
        clearPrepared()
        callback?.invoke(message)
    }

    /** 清空载入回调 */
    private fun clearPrepared() {
        onPrepared = null
        onPrepareFailed = null
    }

    /**
     * 从当前音轨读取编码格式与采样率
     * @param exo - 播放器
     * @returns 格式名与采样率，读不到时为 null
     */
    private fun describeFormat(exo: ExoPlayer): Pair<String, Long>? {
        val groups = exo.currentTrackGroups
        for (groupIndex in 0 until groups.length) {
            val group = groups.get(groupIndex)
            for (trackIndex in 0 until group.length) {
                val format = group.getFormat(trackIndex)
                if (MimeTypes.getTrackType(format.sampleMimeType) != C.TRACK_TYPE_AUDIO) continue
                val name = formatName(format.sampleMimeType)
                val rate = format.sampleRate?.toLong() ?: 0L
                if (name != null) return name to rate
            }
        }
        return null
    }

    /**
     * 把 MIME 类型映射成常见扩展名
     * @param mimeType - 音轨 MIME 类型
     * @returns 扩展名，未知时返回 null
     */
    private fun formatName(mimeType: String?): String? = when (mimeType) {
        MimeTypes.AUDIO_MPEG -> "mp3"
        MimeTypes.AUDIO_FLAC -> "flac"
        MimeTypes.AUDIO_AAC, MimeTypes.AUDIO_MP4 -> "m4a"
        MimeTypes.AUDIO_WAV, MimeTypes.AUDIO_RAW -> "wav"
        MimeTypes.AUDIO_OGG -> "ogg"
        MimeTypes.AUDIO_OPUS -> "opus"
        else -> null
    }

    /**
     * 从异常链里找出 HTTP 状态码，渲染层据此区分鉴权失败与网络故障
     * @param error - 播放异常
     * @returns 状态码，找不到时为 null
     */
    private fun httpStatusOf(error: PlaybackException): Int? {
        var cause: Throwable? = error
        var depth = 0
        while (cause != null && depth < 6) {
            if (cause is HttpDataSource.InvalidResponseCodeException) return cause.responseCode
            cause = cause.cause
            depth++
        }
        return null
    }

    /**
     * 拼接异常描述，带上 `[HttpStatus:N]` 前缀让渲染层能区分取流被拒与网络故障
     * @param error - 播放异常
     * @returns 事件 message 与失败回调使用的描述
     */
    private fun describeError(error: PlaybackException): String {
        val name = PlaybackException.getErrorCodeName(error.errorCode)
        val detail = error.message ?: "播放失败"
        val status = httpStatusOf(error)
        return if (status != null) "[HttpStatus:$status] $name: $detail" else "$name: $detail"
    }

    /** 释放频谱采集器 */
    private fun releaseVisualizer() {
        visualizer?.let { meter ->
            runCatching {
                meter.enabled = false
                meter.release()
            }
        }
        visualizer = null
    }

    /** 释放均衡器与前置增益 */
    private fun releaseEqualizer() {
        equalizer?.let { meter ->
            runCatching {
                meter.enabled = false
                meter.release()
            }
        }
        equalizer = null
        equalizerSessionId = C.AUDIO_SESSION_ID_UNSET
        loudness?.let { gain ->
            runCatching {
                gain.enabled = false
                gain.release()
            }
        }
        loudness = null
        equalizerActive = false
        equalizerAppliedBands = FloatArray(0)
    }

    /**
     * 对波形做粗略的频域拆分
     *
     * 只取低频段且做抽样，够驱动频谱柱状图，避免在主线程上做完整 DFT
     * @param waveform - 8 位无符号波形
     * @returns 0..1 归一化后的频段能量
     */
    private fun spectrumOf(waveform: ByteArray): JSArray {
        val total = waveform.size
        val stride = max(1, total / 256)
        val output = JSArray()
        val binSize = max(1, (total / 2) / FFT_BINS)
        for (bin in 0 until FFT_BINS) {
            val target = bin * binSize
            val omega = 2.0 * PI * target / total
            var real = 0.0
            var imaginary = 0.0
            var index = 0
            while (index < total) {
                val sample = (waveform[index].toInt() and 0xFF) - 128
                real += sample * cos(omega * index)
                imaginary -= sample * sin(omega * index)
                index += stride
            }
            val magnitude = sqrt(real * real + imaginary * imaginary) / total
            output.put(min(1.0, magnitude / FFT_SCALE))
        }
        return output
    }
}


/**
 * 播放通知构建入口的包装
 *
 * 系统拒绝服务进入前台时 Media3 会把整次通知更新连同通知内容一起丢掉，异常只经
 * [MediaSessionService.Listener] 露一次面，调用方拿不到任何反馈。这里留一份最后构建的产物，
 * 被拒时改用普通 notify 落地，卡片内容就不再依赖前台资格
 * @param delegate - 真正的通知构建器，通常是 [DefaultMediaNotificationProvider]
 */
private class PlaybackNotificationProvider(
    private val delegate: MediaNotification.Provider,
) : MediaNotification.Provider {
    /** 最近一次构建出的播放通知，含 Media3 分配的通知 id */
    @Volatile
    var latest: MediaNotification? = null
        private set

    override fun createNotification(
        session: MediaSession,
        customLayout: ImmutableList<CommandButton>,
        actionFactory: MediaNotification.ActionFactory,
        onNotificationChangedCallback: MediaNotification.Provider.Callback,
    ): MediaNotification = delegate.createNotification(
        session,
        customLayout,
        actionFactory,
        onNotificationChangedCallback,
    ).also { latest = it }

    override fun handleCustomCommand(session: MediaSession, action: String, extras: Bundle): Boolean =
        delegate.handleCustomCommand(session, action, extras)

    override fun getNotificationChannelInfo(): MediaNotification.Provider.NotificationChannelInfo =
        delegate.getNotificationChannelInfo()
}


/**
 * 通知栏封面加载器
 *
 * Media3 只有在会话配置了 BitmapLoader 时才会去取封面位图，没配置时通知栏的 largeIcon 永远为空。
 * 这里用稳定 API 的 [BitmapLoader] 接口实现，覆盖本地文件、ContentResolver 与远程图片三条路径，
 * 并对同一个 artworkUri 缓存一张位图，避免歌词重绘通知时反复解码同一张图
 * @param context - 应用上下文，用于解析 content 协议
 * @param client - 复用一份 OkHttp 客户端，负责远程封面下载
 */
private class NotificationBitmapLoader(
    private val context: Context,
    private val client: OkHttpClient,
) : BitmapLoader {
    /** 单条封面缓存，键为 artworkUri */
    @Volatile
    private var cachedKey: String? = null

    @Volatile
    private var cachedBitmap: Bitmap? = null

    private val executor: ListeningExecutorService =
        MoreExecutors.listeningDecorator(Executors.newSingleThreadExecutor())

    /**
     * 声明支持的图片类型
     * @param mimeType - 图片的 MIME 类型
     * @returns 是否为图片类型
     */
    override fun supportsMimeType(mimeType: String): Boolean {
        Log.i(TAG, "supportsMimeType mime=$mimeType")
        return mimeType.startsWith("image/")
    }

    /**
     * 解码内存中的图片数据
     * @param data - 图片字节
     * @returns 解码后的位图
     */
    override fun decodeBitmap(data: ByteArray): ListenableFuture<Bitmap> {
        Log.i(TAG, "decodeBitmap bytes=${data.size}")
        return executor.submit(Callable { runLogged("decodeBitmap") { decodeBytes(data) } })
    }

    /**
     * 按 Uri 读取封面
     * @param uri - 封面地址，支持 file、content 与 http(s)
     * @returns 位图，失败时以异常结束
     */
    override fun loadBitmap(uri: Uri): ListenableFuture<Bitmap> {
        val key = uri.toString()
        Log.i(TAG, "loadBitmap uri=$key")
        val cached = cachedBitmap
        if (cached != null && key == cachedKey) {
            Log.i(TAG, "loadBitmap 命中缓存 ${cached.width}x${cached.height}")
            return Futures.immediateFuture(cached)
        }
        return executor.submit(Callable { runLogged("loadBitmap") { loadAndCache(uri, key) } })
    }

    /**
     * 阻塞读取封面，供通知卡片在后台线程取用
     *
     * 与 [loadBitmap] 共用同一份缓存，命中时不重复下载或解码
     * @param uri - 封面地址
     * @returns 位图
     */
    fun loadBlocking(uri: Uri): Bitmap {
        val key = uri.toString()
        val cached = cachedBitmap
        if (cached != null && key == cachedKey) return cached
        return loadAndCache(uri, key)
    }

    /**
     * 在后台线程执行读取并记录失败原因
     * @param action - 日志里的动作名
     * @param block - 实际读取逻辑
     * @returns 位图
     */
    private fun <T> runLogged(action: String, block: () -> T): T =
        try {
            block()
        } catch (error: Exception) {
            Log.e(TAG, "$action 失败", error)
            throw error
        }

    /**
     * 读取并缓存封面，命中缓存前先按协议分流
     * @param uri - 封面地址
     * @param key - 缓存键
     * @returns 位图
     */
    private fun loadAndCache(uri: Uri, key: String): Bitmap {
        Log.i(TAG, "loadAndCache scheme=${uri.scheme} key=$key")
        val bitmap = when (uri.scheme) {
            "http", "https" -> decodeBytes(download(key))
            "content" -> decodeBytes(readContent(uri, key))
            else -> decodeFile(uri)
        }
        Log.i(TAG, "loadAndCache 成功 ${bitmap.width}x${bitmap.height}")
        cachedKey = key
        cachedBitmap = bitmap
        return bitmap
    }

    /**
     * 通过 ContentResolver 读取图片字节
     * @param uri - content 协议地址
     * @param key - 缓存键，仅用于错误信息
     * @returns 图片字节
     */
    private fun readContent(uri: Uri, key: String): ByteArray =
        context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
            ?: throw IOException("无法读取封面 $key")

    /**
     * 下载远程封面
     * @param url - 图片地址
     * @returns 图片字节
     */
    private fun download(url: String): ByteArray =
        client.newCall(Request.Builder().url(url).build()).execute().use { response ->
            if (!response.isSuccessful) throw IOException("封面下载失败 ${response.code} $url")
            response.body?.bytes() ?: throw IOException("封面响应为空 $url")
        }

    /**
     * 解码字节数组并按上限降采样
     * @param data - 图片字节
     * @returns 位图
     */
    private fun decodeBytes(data: ByteArray): Bitmap {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(data, 0, data.size, bounds)
        val options = BitmapFactory.Options().apply { inSampleSize = sampleSizeOf(bounds) }
        Log.i(
            TAG,
            "decodeBytes bounds=${bounds.outWidth}x${bounds.outHeight} sample=${options.inSampleSize}",
        )
        return BitmapFactory.decodeByteArray(data, 0, data.size, options)
            ?: throw IOException("封面数据无法解码")
    }

    /**
     * 解码本地文件并按上限降采样
     * @param uri - file 协议地址
     * @returns 位图
     */
    private fun decodeFile(uri: Uri): Bitmap {
        val path = uri.path ?: throw IOException("无法读取封面 $uri")
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(path, bounds)
        val options = BitmapFactory.Options().apply { inSampleSize = sampleSizeOf(bounds) }
        return BitmapFactory.decodeFile(path, options) ?: throw IOException("封面文件无法解码 $path")
    }

    /**
     * 计算降采样比例
     *
     * 通知栏大图只需要几百像素，整张解码原图会白白占用堆内存
     * @param bounds - 只读尺寸的解码结果
     * @returns 2 的幂次采样比
     */
    private fun sampleSizeOf(bounds: BitmapFactory.Options): Int {
        var sample = 1
        var size = max(bounds.outWidth, bounds.outHeight)
        while (size > MAX_ARTWORK_SIZE) {
            size /= 2
            sample *= 2
        }
        return sample
    }

    private companion object {
        /** 通知栏封面加载日志标签，便于 logcat 观察加载路径 */
        private const val TAG = "MediaNtfLoader"

        /** 通知栏封面解码上限，单位像素 */
        private const val MAX_ARTWORK_SIZE = 512
    }
}

/**
 * 原生播放插件
 *
 * 暴露给 WebView 的方法与 `src/platform/android/plugins/player.ts` 中的契约一一对应。
 * 播放实体在 [SplayerPlaybackService] 里，插件只做参数校验与事件转发
 */
@CapacitorPlugin(name = "SplayerPlayer")
class SplayerPlayerPlugin : Plugin() {
    companion object {
        /** 服务绑定等待上限，超时后拒绝排队命令，避免渲染层 Promise 永远悬空 */
        private const val SERVICE_BIND_TIMEOUT_MS = 3_000L

        /** 通知权限请求码，结果由系统回填，插件不处理回调 */
        private const val REQUEST_POST_NOTIFICATIONS = 2001

        /** 淡入淡出时长上限，防止异常配置让一次暂停拖上好几秒 */
        private const val MAX_FADE_DURATION_MS = 2_000L
    }

    /**
     * 排队等待播放服务的命令
     * @param call - 对应的渲染层调用，失败时需要 reject
     * @param block - 服务就绪后执行的操作
     */
    private class PendingCommand(
        val call: PluginCall,
        val block: (SplayerPlaybackService) -> Unit
    )

    /** 是否已绑定播放服务 */
    private val bound = AtomicBoolean(false)

    /** 内嵌封面磁盘缓存，首次读取元数据时创建 */
    private val coverStore by lazy { EmbeddedCoverStore(context.cacheDir) }

    /** 是否已发起过通知权限请求，避免每次播放都弹窗 */
    private var notificationPermissionAsked = false

    /** 服务未就绪时排队的命令 */
    private val pending = ArrayDeque<PendingCommand>()

    /** 主线程句柄，Capacitor 要求回调在主线程完成 */
    private val mainHandler = Handler(Looper.getMainLooper())

    /** 播放服务连接 */
    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
            flushPending()
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            bound.set(false)
        }

        /** Media3 对 intent 缺少 SERVICE_INTERFACE 时返回空 binder，此时只能按失败处理 */
        override fun onNullBinding(name: ComponentName?) {
            bound.set(false)
            if (SplayerPlayerBridge.service != null) {
                flushPending()
                return
            }
            failPending("播放服务绑定失败")
        }
    }

    override fun load() {
        SplayerPlayerBridge.sink = object : SplayerPlayerBridge.Sink {
            override fun emit(event: String, payload: JSObject) {
                mainHandler.post { forwardToWeb(event, payload) }
            }
        }
    }

    /**
     * 把原生事件转发给 WebView
     * @param event - 事件名
     * @param payload - 事件负载
     */
    private fun forwardToWeb(event: String, payload: JSObject) {
        notifyListeners(event, payload)
    }

    override fun handleOnDestroy() {
        SplayerPlayerBridge.sink = null
        failPending("播放服务已销毁")
        if (bound.getAndSet(false)) {
            runCatching { context.unbindService(connection) }
        }
        super.handleOnDestroy()
    }

    /**
     * 载入音源
     *
     * 原生侧只负责把 URL 交给 ExoPlayer，远程鉴权头随请求下发，
     * `streaming://` 之类的占位地址已由渲染层解析成最终地址
     */
    @PluginMethod
    fun load(call: PluginCall) {
        val url = call.getString("url")
        if (url.isNullOrBlank()) {
            call.reject("缺少音源地址")
            return
        }
        val token = call.getString("token") ?: ""
        val autoPlay = call.getBoolean("autoPlay", true) ?: true
        val headers = readHeaders(call.getData())
        ensureNotificationPermission()
        withService(call) { service ->
            service.prepare(
                url = url,
                headers = headers,
                token = token,
                autoPlay = autoPlay,
                queueIndex = call.getInt("queueIndex", -1) ?: -1,
                onReady = { payload -> call.resolve(payload) },
                onFailed = { message -> call.reject(message) },
            )
        }
    }

    /** 开始播放 */
    @PluginMethod
    fun play(call: PluginCall) {
        ensureNotificationPermission()
        withService(call) { service ->
            service.play()
            call.resolve()
        }
    }

    /** 暂停播放 */
    @PluginMethod
    fun pause(call: PluginCall) {
        withService(call) { service ->
            service.pause()
            call.resolve()
        }
    }

    /** 停止播放 */
    @PluginMethod
    fun stop(call: PluginCall) {
        withService(call) { service ->
            service.stop()
            call.resolve()
        }
    }

    /** 跳转到指定毫秒位置 */
    @PluginMethod
    fun seek(call: PluginCall) {
        val position = call.getDouble("position") ?: 0.0
        withService(call) { service ->
            service.seekTo(position.toLong())
            call.resolve()
        }
    }

    /** 设置音量 */
    @PluginMethod
    fun setVolume(call: PluginCall) {
        val volume = call.getFloat("volume") ?: 1f
        withService(call) { service ->
            service.setVolume(volume)
            call.resolve()
        }
    }

    /** 实时设置速度、移调与音调同步模式 */
    @PluginMethod
    fun setPlaybackParameters(call: PluginCall) {
        val speed = call.getFloat("speed") ?: 1f
        val semitones = call.getFloat("semitones") ?: 0f
        val pitchSync = call.getBoolean("pitchSync", true) ?: true
        withService(call) { service ->
            runCatching { service.setPlaybackParameters(speed, semitones, pitchSync) }
                .onSuccess { call.resolve(it) }
                .onFailure { call.reject(it.message ?: "设置播放参数失败") }
        }
    }

    /** 读取当前状态 */
    @PluginMethod
    fun getStatus(call: PluginCall) {
        val service = SplayerPlayerBridge.service
        if (service == null) {
            call.resolve(idleStatus())
            return
        }
        mainHandler.post { call.resolve(service.statusSnapshot()) }
    }

    /** 开关频谱推送 */
    @PluginMethod
    fun setFftEnabled(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        withService(call) { service ->
            service.setFftEnabled(enabled)
            call.resolve()
        }
    }

    /** 整组下发均衡器设置 */
    @PluginMethod
    fun setEqualizer(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        val preamp = call.getFloat("preamp") ?: 0f
        val bands = readBands(call)
        withService(call) { service ->
            runCatching { service.applyEqualizer(enabled, bands, preamp) }
                .onSuccess { call.resolve(it) }
                .onFailure { call.reject(it.message ?: "均衡器应用失败") }
        }
    }

    /** 更新通知栏与锁屏信息 */
    @PluginMethod
    fun updateNowPlaying(call: PluginCall) {
        val liked = call.getBoolean("liked", false) ?: false
        withService(call) { service ->
            service.applyNowPlaying(buildMetadata(call.getData()), liked)
            call.resolve()
        }
    }

    /**
     * 读取待渲染层幂等重放的收藏意图，不删除记录
     * @param call - changes 为 [{requestId,trackId,source,liked}]
     */
    @PluginMethod
    fun drainFavoriteChanges(call: PluginCall) {
        val changes = JSArray()
        for (change in NativeLikeStore.drain(context)) {
            changes.put(
                JSObject()
                    .put("requestId", change.requestId)
                    .put("trackId", change.trackId)
                    .put("source", change.source)
                    .put("liked", change.liked),
            )
        }
        call.resolve(JSObject().put("changes", changes))
    }

    /**
     * 渲染层已按期望状态执行成功，移除对应意图
     * @param call - requestIds 为已执行的意图 id
     */
    @PluginMethod
    fun ackFavoriteChanges(call: PluginCall) {
        val ids = readRequestIds(call)
        NativeLikeStore.acknowledge(context, ids)
        call.resolve()
    }

    /**
     * 渲染层无法执行，回滚通知栏的乐观显示
     * @param call - requestIds 与 renderer 实际 liked
     */
    @PluginMethod
    fun rejectFavoriteChanges(call: PluginCall) {
        val ids = readRequestIds(call)
        val actual = call.getBoolean("liked", false) ?: false
        val affected = NativeLikeStore.reject(context, ids, actual)
        if (affected == null) {
            call.resolve(JSObject().put("affected", false))
            return
        }
        withService(call) { service ->
            service.refreshFavoriteDisplay(affected)
            call.resolve(JSObject().put("affected", true).put("liked", affected))
        }
    }

    /**
     * 读取请求 id 数组
     * @param call - 插件调用
     * @returns 非空 id 列表
     */
    private fun readRequestIds(call: PluginCall): List<String> {
        val array = call.getArray("requestIds") ?: JSArray()
        return (0 until array.length()).mapNotNull { array.optString(it, "").takeIf { id -> id.isNotEmpty() } }
    }

    /**
     * 预置播放窗口
     *
     * 只用于曲尾兜底，元数据用原始曲名与歌手：冻结期间切歌时不会把上一首的歌词行当成标题
     * @param call - items 为按播放顺序排列的后续曲目，loop 表示窗口是否覆盖完整一轮队列
     */
    @PluginMethod
    fun setNextItems(call: PluginCall) {
        val array = call.getArray("items") ?: JSArray()
        val items = ArrayList<NextWindowItem>(array.length())
        for (index in 0 until array.length()) {
            val raw = array.optJSONObject(index) ?: continue
            val url = raw.optString("url", "")
            val mediaId = raw.optString("mediaId", "")
            if (url.isEmpty() || mediaId.isEmpty()) continue
            items.add(
                NextWindowItem(
                    url,
                    readHeaders(raw),
                    mediaId,
                    buildMetadata(raw),
                    raw.optString("lyricKey", ""),
                ),
            )
        }
        val loop = call.getBoolean("loop", false) == true
        withService(call) { service ->
            service.syncNativeQueue(
                parseNativeQueueEntries(call.getArray("queue") ?: JSArray()),
                call.getString("level") ?: "exhigh",
                call.getString("songLevel") ?: "hq",
            )
            service.applyNextWindow(items, loop)
            val entries = JSArray()
            for ((mediaId, lyricKey) in service.windowLyricEntries()) {
                entries.put(JSObject().put("mediaId", mediaId).put("lyricKey", lyricKey))
            }
            call.resolve(JSObject().put("entries", entries))
        }
    }

    /** 撤销预置的下一首 */
    @PluginMethod
    fun clearNextItem(call: PluginCall) {
        withService(call) { service ->
            service.clearNextItem()
            call.resolve()
        }
    }

    /**
     * 同步自主续窗的队列登记快照
     *
     * 窗口走保留路径时不经 setNextItems，登记也必须跟随当前队列刷新，
     * 否则原生续窗会解析到已被删除或移动的曲目
     * @param call - queue 为整条队列的可解析身份快照，level 为网易云档位，songLevel 为渲染层档位
     */
    @PluginMethod
    fun syncNativeQueueSnapshot(call: PluginCall) {
        val entries = parseNativeQueueEntries(call.getArray("queue") ?: JSArray())
        withService(call) { service ->
            service.syncNativeQueue(
                entries,
                call.getString("level") ?: "exhigh",
                call.getString("songLevel") ?: "hq",
            )
            call.resolve()
        }
    }

    /**
     * 把渲染层下发的队列快照解析成登记项
     * @param array - 队列快照数组
     * @returns 登记项列表
     */
    private fun parseNativeQueueEntries(array: JSArray): ArrayList<NativeQueueEntry> {
        val entries = ArrayList<NativeQueueEntry>()
        for (index in 0 until array.length()) {
            val raw = array.optJSONObject(index) ?: continue
            val queueIndex = raw.optInt("queueIndex", -1)
            if (queueIndex < 0) continue
            entries.add(
                NativeQueueEntry(
                    queueIndex = queueIndex,
                    trackId = raw.optString("trackId", ""),
                    source = raw.optString("source", ""),
                    songId = raw.optString("songId", ""),
                    extId = raw.optString("extId", ""),
                    contentId = raw.optString("contentId", ""),
                    mediaMid = raw.optString("mediaMid", ""),
                    albumId = raw.optString("albumId", ""),
                    localPath = raw.optString("localPath", ""),
                    title = raw.optString("title", ""),
                    artist = raw.optString("artist", ""),
                    album = raw.optString("album", ""),
                    durationMs = raw.optDouble("duration", 0.0).toLong(),
                    coverUrl = raw.optString("coverUrl", ""),
                ),
            )
        }
        return entries
    }

    /** 同步循环模式，`one` 交给播放器循环 */
    @PluginMethod
    fun setRepeatMode(call: PluginCall) {
        val mode = call.getString("mode").orEmpty()
        withService(call) { service ->
            service.setRepeatMode(mode)
            call.resolve()
        }
    }

    /**
     * 同步淡入淡出时长
     *
     * 设置值为 0 表示直接切换音量，渲染层在关闭淡入淡出时正是这样下发；
     * 只写单例字段，不绑定服务，免得应用启动阶段为存一个数字就弹出前台通知
     * @param call - duration 为毫秒时长，缺省或非法值按 0 处理
     */
    @PluginMethod
    fun setFadeDuration(call: PluginCall) {
        val raw = call.getDouble("duration") ?: 0.0
        SplayerPlayerBridge.fadeDurationMs = raw.toLong().coerceIn(0L, MAX_FADE_DURATION_MS)
        call.resolve()
    }

    /**
     * 同步音频焦点开关
     *
     * 关闭后不申请焦点、不因其他应用抢焦点暂停，并立即放弃已有请求；
     * 开关先写桥接单例，服务未启动时无需为保存设置提前拉起前台通知
     * @param call - enabled 为是否启用音频焦点接管，缺省按开启处理
     */
    @PluginMethod
    fun setAudioFocusEnabled(call: PluginCall) {
        val enabled = call.getBoolean("enabled", true) ?: true
        SplayerPlayerBridge.audioFocusEnabled = enabled
        val service = SplayerPlayerBridge.service
        if (service == null) {
            call.resolve()
            return
        }
        mainHandler.post {
            if (
                service === SplayerPlayerBridge.service &&
                enabled == SplayerPlayerBridge.audioFocusEnabled
            ) {
                service.setAudioFocusEnabled(enabled)
            }
            call.resolve()
        }
    }

    /**
     * 按调用参数构造媒体元数据
     *
     * 曲目 id 与来源写进 extras：通知栏收藏要能在渲染层不在场时定位曲目，
     * 而媒体项的 mediaId 是载入批次令牌，不能拿来当曲目 id
     * @param source - 带 title/artist/album/duration/coverPath/coverUrl/trackId/source 的调用或窗口项
     * @returns 媒体元数据
     */
    private fun buildMetadata(source: JSONObject): MediaMetadata =
        buildPlaybackMetadata(source)

    /**
     * 更新通知栏歌词
     *
     * 渲染层按行推送，原生侧只比较文本并合并刷新，换行时只替换会话的元数据替身，
     * 真播放器的媒体项与播放位置都不动，因此不会打断音频或让进度回退
     * @param call - line 为当前歌词行，next 为下一条歌词，asTitle 表示歌词当标题，可都为空串
     */
    @PluginMethod
    fun setNotificationLyric(call: PluginCall) {
        val line = call.getString("line").orEmpty()
        val next = call.getString("next").orEmpty()
        val asTitle = call.getBoolean("asTitle", false) == true
        withService(call) { service ->
            service.updateNotificationLyric(line, next, asTitle)
            call.resolve()
        }
    }

    /**
     * 更新某个播放项的歌词时间轴
     *
     * 渲染层活跃时把当前曲与预置窗口内各曲的完整时间轴交过来，原生按播放项身份切换，
     * 后台与页面冻结期间的歌词推进不再依赖 WebView
     * @param call - itemKey 为播放项身份，lines 为
     *   [{startTime,endTime,text,translatedText,isBackground}]，offsetMs 为歌词偏移，
     *   asTitle 为通知栏歌词开关，showTranslation 为是否优先显示翻译
     */
    @PluginMethod
    fun setNotificationLyricTimeline(call: PluginCall) {
        val itemKey = call.getString("itemKey").orEmpty()
        val asTitle = call.getBoolean("asTitle", false) == true
        val showTranslation = call.getBoolean("showTranslation", false) == true
        val offsetMs = (call.getDouble("offsetMs") ?: 0.0).toLong()
        val array = call.getArray("lines") ?: JSArray()
        val marks = ArrayList<NotificationLyricMark>(array.length())
        for (index in 0 until array.length()) {
            val raw = array.optJSONObject(index) ?: continue
            val text = raw.optString("text", "")
            marks.add(
                NotificationLyricMark(
                    startTime = raw.optDouble("startTime", 0.0).toLong(),
                    endTime = raw.optDouble("endTime", 0.0).toLong(),
                    text = text,
                    isBackground = raw.optBoolean("isBackground", false) ||
                        raw.optBoolean("isBG", false),
                    translatedText = raw.optString("translatedText", text),
                ),
            )
        }
        withService(call) { service ->
            service.updateNotificationLyricTimeline(
                itemKey,
                marks,
                offsetMs,
                asTitle,
                showTranslation,
            )
            call.resolve()
        }
    }

    /**
     * 提取内嵌元数据与封面
     *
     * 只为本地文件调用：远程地址需要整段探测，代价过高，交给流媒体分区处理
     */
    @PluginMethod
    fun extractMetadata(call: PluginCall) {
        val url = call.getString("url")
        if (url.isNullOrBlank()) {
            call.reject("缺少音源地址")
            return
        }
        val headers = readHeaders(call.getData())
        Thread {
            val payload = runCatching { readMetadata(url, headers) }.getOrElse { error ->
                mainHandler.post { call.reject(error.message ?: "元数据提取失败") }
                return@Thread
            }
            mainHandler.post { call.resolve(payload) }
        }.start()
    }

    /**
     * 等待服务就绪后执行命令
     * @param call - 当前调用，服务未启动时先绑定
     * @param block - 服务就绪后执行的操作
     */
    private fun withService(call: PluginCall, block: (SplayerPlaybackService) -> Unit) {
        val service = SplayerPlayerBridge.service
        if (service != null) {
            mainHandler.post { block(service) }
            return
        }
        pending.addLast(PendingCommand(call, block))
        if (!ensureBound()) {
            failPending("播放服务不可用")
            return
        }
        mainHandler.removeCallbacks(bindWatchdog)
        mainHandler.postDelayed(bindWatchdog, SERVICE_BIND_TIMEOUT_MS)
    }

    /** 绑定迟迟不回调时兜底，防止渲染层 Promise 悬空 */
    private val bindWatchdog = Runnable {
        if (SplayerPlayerBridge.service == null) {
            bound.set(false)
            failPending("播放服务绑定超时")
        }
    }

    /**
     * 首次播放时申请通知权限
     *
     * Android 13 起没有 POST_NOTIFICATIONS 时媒体通知会被静默丢弃，歌曲照常播但没有通知栏控制，
     * 所以放在第一次播放前请求，且整个进程只弹一次
     */
    private fun ensureNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (notificationPermissionAsked) return
        val host = activity ?: return
        val granted = host.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        if (granted) return
        notificationPermissionAsked = true
        runCatching {
            host.requestPermissions(
                arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                REQUEST_POST_NOTIFICATIONS,
            )
        }
    }

    /**
     * 绑定播放服务，重复调用无副作用
     *
     * Media3 的 MediaSessionService 只对带 SERVICE_INTERFACE action 的 intent 返回 binder
     * @returns 绑定成功或已在绑定中时为 true
     */
    private fun ensureBound(): Boolean {
        if (!bound.compareAndSet(false, true)) return true
        val intent = Intent(context, SplayerPlaybackService::class.java)
            .setAction(MediaSessionService.SERVICE_INTERFACE)
        val ok = runCatching {
            context.bindService(intent, connection, Context.BIND_AUTO_CREATE)
        }.getOrDefault(false)
        if (!ok) {
            bound.set(false)
        }
        return ok
    }

    /** 服务就绪后按顺序执行排队命令 */
    private fun flushPending() {
        val service = SplayerPlayerBridge.service ?: return
        mainHandler.removeCallbacks(bindWatchdog)
        val queued = pending.toList()
        pending.clear()
        mainHandler.post {
            queued.forEach { command -> runCatching { command.block(service) } }
        }
    }

    /**
     * 以失败结束所有排队命令
     * @param message - 回传给渲染层的错误文本     */
    private fun failPending(message: String) {
        mainHandler.removeCallbacks(bindWatchdog)
        val queued = pending.toList()
        pending.clear()
        mainHandler.post {
            queued.forEach { command -> command.call.reject(message) }
        }
    }

    /**
     * 读取鉴权头
     * @param source - 带 headers 字段的调用或窗口项
     * @returns 请求头键值对，缺省为空表     */
    private fun readHeaders(source: JSONObject): Map<String, String> {
        val raw = source.optJSONObject("headers") ?: return emptyMap()
        val result = LinkedHashMap<String, String>()
        val keys = raw.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            if (!raw.has(key)) continue
            result[key] = raw.optString(key, "")
        }
        return result
    }

    /**
     * 读取频段增益
     * @param call - 当前调用
     * @returns 最多十段的增益，单位 dB
     */
    private fun readBands(call: PluginCall): FloatArray {
        val array = call.getArray("bands") ?: return FloatArray(0)
        val count = min(array.length(), AudioTuningPolicy.MAX_BANDS)
        val bands = FloatArray(count)
        for (index in 0 until count) {
            bands[index] = array.optDouble(index, 0.0).toFloat()
        }
        return bands
    }

    /**
     * 空闲状态快照，服务尚未启动时使用
     * @returns 与 `NativePlayerStatus` 对应的对象
     */
    private fun idleStatus(): JSObject {
        val payload = JSObject()
        payload.put("state", "idle")
        payload.put("position", 0L)
        payload.put("duration", 0L)
        payload.put("volume", 1.0)
        payload.put("token", "")
        payload.put("playbackSpeed", 1.0)
        payload.put("effectivePitch", 1.0)
        payload.put("pitchSemitones", 0)
        payload.put("pitchSync", true)
        payload.put("equalizerRequested", false)
        payload.put("equalizerActive", false)
        payload.put("equalizerBands", JSArray())
        payload.put("equalizerPreamp", 0.0)
        return payload
    }

    /**
     * 读取内嵌元数据与封面
     * @param url - 本地音源地址
     * @param headers - 远程地址的鉴权头，本地文件忽略
     * @returns 与 `NativeTrackMeta` 对应的对象     */
    private fun readMetadata(url: String, headers: Map<String, String>): JSObject {
        val retriever = MediaMetadataRetriever()
        try {
            val uri = resolveCompatUri(url)
            val scheme = uri.scheme
            if (scheme == null || scheme == "file") {
                retriever.setDataSource(uri.path ?: url)
            } else if (scheme == "http" || scheme == "https") {
                retriever.setDataSource(url, headers)
            } else {
                retriever.setDataSource(context, uri)
            }

            val payload = JSObject()
            payload.put("title", readText(retriever, MediaMetadataRetriever.METADATA_KEY_TITLE))
            payload.put("artist", readText(retriever, MediaMetadataRetriever.METADATA_KEY_ARTIST))
            payload.put("album", readText(retriever, MediaMetadataRetriever.METADATA_KEY_ALBUM))
            payload.put("lyrics", EmbeddedLyrics.extract(context, uri))
            payload.put("duration", durationOf(retriever))
            payload.put("bitrate", readNumber(retriever, MediaMetadataRetriever.METADATA_KEY_BITRATE))
            payload.put("sampleRate", sampleRateOf(retriever))
            payload.put("bitDepth", bitDepthOf(retriever))
            payload.put("coverPath", writeCover(url, retriever.embeddedPicture))
            return payload
        } finally {
            retriever.release()
        }
    }

    /**
     * 读取一项文本元数据
     * @param retriever - 元数据读取器
     * @param key - 元数据键
     * @returns 元数据文本，缺失时为空串
     */
    private fun readText(retriever: MediaMetadataRetriever, key: Int): String =
        retriever.extractMetadata(key) ?: ""

    /**
     * 读取一项数值元数据
     * @param retriever - 元数据读取器
     * @param key - 元数据键
     * @returns 数值，缺失或非法时为 0
     */
    private fun readNumber(retriever: MediaMetadataRetriever, key: Int): Long =
        readText(retriever, key).toLongOrNull() ?: 0L

    /**
     * 读取时长
     * @param retriever - 元数据读取器
     * @returns 毫秒时长，读不到时为 0
     */
    private fun durationOf(retriever: MediaMetadataRetriever): Long =
        readNumber(retriever, MediaMetadataRetriever.METADATA_KEY_DURATION)

    /**
     * 读取采样率，Android 12 以下拿不到，用零表示未知
     * @param retriever - 元数据读取器
     * @returns 采样率，未知时为 0
     */
    private fun sampleRateOf(retriever: MediaMetadataRetriever): Long {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return 0L
        val raw = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_SAMPLERATE) ?: return 0L
        return raw.toLongOrNull() ?: 0L
    }

    /**
     * 读取位深，Android 12 以下拿不到，用零表示未知
     * @param retriever - 元数据读取器
     * @returns 位深，未知时为 0
     */
    private fun bitDepthOf(retriever: MediaMetadataRetriever): Long {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return 0L
        val raw = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITS_PER_SAMPLE) ?: return 0L
        return raw.toLongOrNull() ?: 0L
    }

    /**
     * 把内嵌封面写入缓存目录
     *
     * 文件名取音源地址的摘要前缀，同一首歌重复提取不会产生新文件；
     * 目录超过上限时删掉最旧的文件，避免缓存无界增长
     * @param source - 音源地址，作为摘要输入
     * @param picture - 内嵌图片字节
     * @returns 封面文件绝对路径，没有内嵌图片时为 null
     */
    private fun writeCover(source: String, picture: ByteArray?): String? {
        return coverStore.write(source, picture)
    }
}

/**
 * 解析 WebView 侧传入的地址
 *
 * Capacitor 把本地文件包装成 `https://localhost/_capacitor_file_/...`，
 * 播放器与通知封面都无法经本地服务访问，需要还原成 file 或 content 协议。
 * 服务与插件都要用，故放在文件末尾
 * @param raw - 渲染层传入的地址
 * @returns 原生可直接打开的 Uri
 */
internal fun resolveCompatUri(raw: String): Uri {
    val filePrefix = "/_capacitor_file_"
    val contentPrefix = "/_capacitor_content_"
    return when {
        raw.contains(filePrefix) -> Uri.parse("file://" + raw.substringAfter(filePrefix))
        // Capacitor 只把 content:/ 换成前缀，剩下的 /authority/path 原样保留，
        // 所以还原时必须补回一个斜杠并保留百分号编码：多补斜杠会丢掉 authority，
        // 解码会把 SAF 文档 ID 里的 %3A 和 %2F 变成 : 与 /，两种情况都会打不开文件
        raw.contains(contentPrefix) -> Uri.parse("content:/" + raw.substringAfter(contentPrefix))

        raw.startsWith("http") || raw.startsWith("file:") || raw.startsWith("content:") -> Uri.parse(raw)
        File(raw).isAbsolute -> Uri.fromFile(File(raw))
        else -> Uri.parse(raw)
    }
}

/**
 * 应用未运行时在原生侧记下的收藏变更
 *
 * 收藏的权威数据在渲染层，应用被划掉时它拿不到写入机会，所以这里先记成一份待取走的清单；
 * 渲染层醒来取走后立即清空，不长期持有第二份收藏数据
 */
internal object NativeLikeStore {
    private const val PREFS_NAME = "splayer_likes"
    private const val STATE_KEY = "favorite-state-v2"
    private val lock = Any()

    /**
     * 在锁内读取快照
     * @param context - 应用上下文
     * @returns 当前快照
     */
    private fun read(context: Context): FavoriteSnapshot =
        decodeFavoriteSnapshot(context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(STATE_KEY, null))

    /**
     * 同步落盘快照，进程随后被杀也不丢
     * @param context - 应用上下文
     * @param snapshot - 新快照
     */
    private fun write(context: Context, snapshot: FavoriteSnapshot) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putString(STATE_KEY, encodeFavoriteSnapshot(snapshot)).commit()
    }

    /**
     * 合并渲染层推送的收藏状态
     * @param context - 应用上下文
     * @param trackId - 曲目 id
     * @param source - 曲目来源
     * @param liked - 渲染层状态
     * @param revision - 渲染层版本号
     * @returns 通知栏实际应显示的状态
     */
    fun sync(context: Context, trackId: String, source: String, liked: Boolean, revision: Long): Boolean =
        synchronized(lock) {
            val snapshot = read(context)
            val next = syncFavoriteSnapshot(snapshot, trackId, source, liked, revision)
            if (next != snapshot) write(context, next)
            next.liked
        }

    /**
     * 没有渲染层推送时读取某曲应显示的状态
     * @param context - 应用上下文
     * @param trackId - 曲目 id
     * @param source - 曲目来源
     * @param fallback - 没有记录时的默认值
     * @returns 显示状态
     */
    fun displayed(context: Context, trackId: String, source: String, fallback: Boolean): Boolean =
        synchronized(lock) {
            val snapshot = read(context)
            snapshot.pending.lastOrNull { it.trackId == trackId && it.source == source }?.liked
                ?: if (snapshot.trackId == trackId && snapshot.source == source) snapshot.liked else fallback
        }

    /**
     * 记录一次通知栏点击
     * @param context - 应用上下文
     * @param trackId - 曲目 id
     * @param source - 曲目来源
     * @param fallbackLiked - 当前显示值
     * @param requestId - 幂等标识
     * @returns 新意图，无法记录时为 null
     */
    fun toggle(
        context: Context,
        trackId: String,
        source: String,
        fallbackLiked: Boolean,
        requestId: String,
    ): FavoriteChange? = synchronized(lock) {
        val snapshot = read(context)
        val (next, change) = toggleFavoriteSnapshot(snapshot, trackId, source, fallbackLiked, requestId) ?: return null
        write(context, next)
        change
    }

    /**
     * 读取尚未确认的意图，不清空，渲染层失联后可再次重放
     * @param context - 应用上下文
     * @returns 待处理意图列表
     */
    fun drain(context: Context): List<FavoriteChange> = synchronized(lock) { read(context).pending }

    /**
     * 渲染层确认执行后移除意图
     * @param context - 应用上下文
     * @param requestIds - 已执行的意图 id
     */
    fun acknowledge(context: Context, requestIds: Collection<String>) {
        synchronized(lock) {
            val snapshot = read(context)
            val next = acknowledgeFavoriteSnapshot(snapshot, requestIds)
            if (next != snapshot) write(context, next)
        }
    }

    /**
     * 渲染层拒绝执行后回滚显示状态
     * @param context - 应用上下文
     * @param requestIds - 拒绝的意图 id
     * @param actualLiked - 真实收藏状态
     * @returns 当前曲目被回滚后的显示值，未受影响时为 null
     */
    fun reject(context: Context, requestIds: Collection<String>, actualLiked: Boolean): Boolean? =
        synchronized(lock) {
            val snapshot = read(context)
            val (next, affected) = rejectFavoriteSnapshot(snapshot, requestIds, actualLiked)
            if (next != snapshot) write(context, next)
            affected
        }

    /**
     * 返回原生当前是否还持有后台点击的待确认终态
     * @param context - 应用上下文
     * @returns 有未确认意图时为 true
     */
    fun hasPending(context: Context): Boolean = synchronized(lock) { read(context).pending.isNotEmpty() }
}

/**
 * 通知栏歌词派生后的标题与副标题
 * @property title - 通知栏标题
 * @property artist - 通知栏副标题（歌手行）
 */
internal data class NotificationLyricTexts(val title: String, val artist: String)

/**
 * 按歌词展示模式派生通知栏标题与副标题
 *
 * 只有开启通知栏歌词时才把歌词提到标题、歌曲信息挪到副标题；关闭或没有歌词时返回 null
 * @param title - 曲目名称
 * @param artist - 曲目歌手
 * @param lyric - 当前要展示的歌词
 * @param asTitle - 通知栏歌词开关
 * @returns 派生后的文字，关闭或没有歌词时返回 null 表示沿用原元数据
 */
internal fun resolveNotificationLyricTexts(
    title: String,
    artist: String,
    lyric: String,
    asTitle: Boolean,
): NotificationLyricTexts? {
    if (!asTitle || lyric.isEmpty()) return null
    return NotificationLyricTexts(
        title = lyric,
        artist = listOf(title, artist).filter { it.isNotEmpty() }.joinToString(" · "),
    )
}

/**
 * 通知栏歌词时间轴上的一行
 * @property startTime - 行开始时间，毫秒
 * @property endTime - 行结束时间，毫秒
 * @property text - 通知栏展示文本，已按渲染层规则拼接、截断
 * @property isBackground - 是否为背景歌词行
 * @property translatedText - 优先显示翻译时的文本，无译文时回退原文
 */
data class NotificationLyricMark(
    val startTime: Long,
    val endTime: Long,
    val text: String,
    val isBackground: Boolean,
    val translatedText: String = text,
)

/**
 * 某个播放项的歌词时间轴与偏移
 * @property marks - 按时间升序的歌词行
 * @property offsetMs - 歌词偏移，与播放位置相加后再取行
 * @property showTranslation - 是否优先展示翻译歌词
 */
data class NotificationLyricTimeline(
    val marks: List<NotificationLyricMark>,
    val offsetMs: Long,
    val showTranslation: Boolean = false,
)

/**
 * 某一时刻通知栏展示的当前行与下一行
 * @property line - 当前行文本
 * @property next - 下一行文本
 */
internal data class NotificationLyricLines(val line: String, val next: String)

/**
 * 按装载或续窗参数构造媒体元数据
 *
 * 曲目 id 与来源写进 extras：通知栏收藏与自主续窗要能在渲染层不在场时定位曲目，
 * 而媒体项的 mediaId 是载入批次令牌，不能拿来当曲目 id
 * @param source - 带 title/artist/album/duration/coverPath/coverUrl/trackId/source 的调用或窗口项
 * @returns 媒体元数据
 */
internal fun buildPlaybackMetadata(source: JSONObject): MediaMetadata {
    val duration = source.optDouble("duration", 0.0)
    val builder = MediaMetadata.Builder()
        .setTitle(source.optString("title", "").ifEmpty { null })
        .setArtist(source.optString("artist", "").ifEmpty { null })
        .setAlbumTitle(source.optString("album", "").ifEmpty { null })
        .setDurationMs(if (duration > 0) duration.toLong() else null)
        .setIsBrowsable(false)
        .setIsPlayable(true)
    val extras = Bundle()
    source.optString("trackId", "").takeIf { it.isNotEmpty() }?.let { trackId ->
        extras.putString(SplayerPlaybackService.EXTRA_TRACK_ID, trackId)
    }
    source.optString("source", "").takeIf { it.isNotEmpty() }?.let { trackSource ->
        extras.putString(SplayerPlaybackService.EXTRA_SOURCE, trackSource)
    }
    source.optString("lyricKey", "").takeIf { it.isNotEmpty() }?.let { lyricKey ->
        extras.putString(SplayerPlaybackService.EXTRA_ITEM_KEY, lyricKey)
    }
    source.optInt("queueIndex", -1).takeIf { it >= 0 }?.let { queueIndex ->
        extras.putInt(SplayerPlaybackService.EXTRA_QUEUE_INDEX, queueIndex)
    }
    source.optLong("likedRevision", 0L).let { revision ->
        extras.putLong(SplayerPlaybackService.EXTRA_LIKED_REVISION, revision)
    }
    if (!extras.isEmpty) builder.setExtras(extras)
    // 本地曲目用抽好的封面文件；在线曲目的封面是 Capacitor 的本地缓存地址或远程地址
    val coverPath = source.optString("coverPath", "").takeIf { it.isNotEmpty() }
    val coverUrl = source.optString("coverUrl", "").takeIf { it.isNotEmpty() }
    val artwork = when {
        coverPath != null -> Uri.fromFile(File(coverPath))
        coverUrl == null -> null
        coverUrl.startsWith("http") -> Uri.parse(coverUrl)
        else -> resolveCompatUri(coverUrl)
    }
    Log.i("MediaNtfArtwork", "artwork=$artwork coverPath=$coverPath coverUrl=$coverUrl")
    if (artwork != null) runCatching { builder.setArtworkUri(artwork) }
    return builder.build()
}

/**
 * 判断 REPEAT 切换是否跨了具体媒体项
 *
 * 单曲循环与队尾回绕都会被 Media3 报成 REPEAT，重复曲目又共享歌词身份与媒体项 id；
 * 只有切换前后队列下标不同才说明换了媒体项，需要让渲染层按自动前进复位进度
 * @param reason - onMediaItemTransition 回传的切换原因
 * @param previousItemIndex - 切换前记录的当前媒体项下标，未知为 -1
 * @param currentItemIndex - 切换后的当前媒体项下标
 * @returns 是跨媒体项的回绕时为 true
 */
internal fun isRepeatWrap(reason: Int, previousItemIndex: Int, currentItemIndex: Int): Boolean =
    reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT &&
        previousItemIndex >= 0 &&
        previousItemIndex != currentItemIndex

/**
 * 二分找最后一条已开始的歌词
 * @param marks - 按 startTime 升序的歌词行
 * @param time - 已叠加偏移的播放位置
 * @returns 行下标，全部未开始时为 -1
 */
internal fun pickLatestStartedIndex(marks: List<NotificationLyricMark>, time: Long): Int {
    var low = 0
    var high = marks.size - 1
    var result = -1
    while (low <= high) {
        val mid = (low + high) ushr 1
        if (marks[mid].startTime <= time) {
            result = mid
            low = mid + 1
        } else {
            high = mid - 1
        }
    }
    return result
}

/**
 * 复刻 lyric-kit findLyricIndex 的无 prev 分支
 *
 * 已开始的最后一行仍在 endTime 内就用它；越过 endTime 但下一行还没开始时保持原行；
 * 再往后回退到最近的非背景行，找不到为 -1
 * @param marks - 歌词行
 * @param time - 已叠加偏移的播放位置
 * @returns 当前行下标，无匹配为 -1
 */
internal fun findNotificationLyricIndex(marks: List<NotificationLyricMark>, time: Long): Int {
    if (marks.isEmpty()) return -1
    val result = pickLatestStartedIndex(marks, time)
    if (result >= 0) {
        if (time < marks[result].endTime) return result
        val next = marks.getOrNull(result + 1)
        if (next == null || time < next.startTime) return result
    }
    for (index in result downTo 0) {
        if (!marks[index].isBackground) return index
    }
    return -1
}

/**
 * 按时间轴与偏移计算通知栏当前行与下一行
 * @param timeline - 歌词时间轴
 * @param positionMs - 播放器当前位置
 * @returns 当前行与下一行；首句前当前行为空、下一行占位第一句
 */
internal fun notificationLyricLinesAt(
    timeline: NotificationLyricTimeline,
    positionMs: Long,
): NotificationLyricLines {
    val marks = timeline.marks
    if (marks.isEmpty()) return NotificationLyricLines("", "")
    val index = findNotificationLyricIndex(marks, positionMs + timeline.offsetMs)
    if (index < 0) return NotificationLyricLines("", notificationLyricText(marks[0], timeline))
    return NotificationLyricLines(
        notificationLyricText(marks[index], timeline),
        marks.getOrNull(index + 1)?.let { notificationLyricText(it, timeline) }.orEmpty(),
    )
}

/**
 * 按歌词显示模式取一行通知栏文本
 * @param mark - 歌词行
 * @param timeline - 该行所属时间轴，携带翻译显示开关
 * @returns 开启翻译时使用译文并回退原文，否则保持原行为
 */
internal fun notificationLyricText(
    mark: NotificationLyricMark,
    timeline: NotificationLyricTimeline,
): String =
    if (timeline.showTranslation) mark.translatedText.ifEmpty { mark.text } else mark.text
