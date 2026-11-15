package com.zhijing.core.media

/**
 * 弱盒子（2–4G 内存、minSdk 28 级硬件）上的媒体参数，全 App 一份，改这里就改所有播放器。
 */
object MediaLimits {
    /** 图片缓存占总堆内存的比例（1/8），并夹在上下限之间 */
    const val IMAGE_CACHE_DIVISOR = 8
    const val IMAGE_CACHE_MIN_BYTES = 8 * 1024 * 1024
    const val IMAGE_CACHE_MAX_BYTES = 64 * 1024 * 1024

    /** 播放卡住的判定：位置这么久没动就换下一项 */
    const val STALL_TIMEOUT_MS = 12_000L
    const val STALL_POLL_MS = 1_000L

    /** 视频缓冲上限（弱盒子只留一路硬解、几十 MB 缓冲，不按默认的几百 MB 留） */
    const val VIDEO_MIN_BUFFER_MS = 3_000
    const val VIDEO_MAX_BUFFER_MS = 12_000
    const val VIDEO_FOR_PLAYBACK_MS = 1_500
    const val VIDEO_FOR_PLAYBACK_AFTER_REBUFFER_MS = 3_000
    const val VIDEO_TARGET_BUFFER_BYTES = 24 * 1024 * 1024
    const val VIDEO_BACK_BUFFER_MS = 0

    /** 同时最多几路视频在解（硬解只有一路，多开必抢） */
    const val MAX_VIDEO_PLAYERS = 1

    /** 进程堆上限按比例算图片缓存字节数 */
    fun imageCacheBytes(maxMemory: Long): Int =
        (maxMemory / IMAGE_CACHE_DIVISOR)
            .coerceIn(IMAGE_CACHE_MIN_BYTES.toLong(), IMAGE_CACHE_MAX_BYTES.toLong())
            .toInt()
}

/** 视频出的两种毛病：解不了 / 播着不动 */
enum class VideoTrouble { DECODE_ERROR, STALL }

/** 出了毛病之后怎么办：换下一项，或停在封面帧 */
enum class VideoFallback { NEXT_ITEM, POSTER }

/**
 * 视频失败兜底规则（纯函数）：自动轮播且还有下一项才往下走；只剩这一项、或手动翻页模式就停在海报上。
 * 手动模式下游客自己控制看哪一项，界面不替他翻页。
 */
object VideoFailurePolicy {
    fun decide(hasNext: Boolean, autoAdvance: Boolean): VideoFallback =
        if (autoAdvance && hasNext) VideoFallback.NEXT_ITEM else VideoFallback.POSTER
}

/**
 * 卡住看门狗：每 [MediaLimits.STALL_POLL_MS] 喂一次播放位置，位置超过 [timeoutMs] 没动就算卡住。
 * 只在播放中喂（暂停、退到后台不算卡住）；换项时 [reset]。
 */
class StallWatchdog(private val timeoutMs: Long = MediaLimits.STALL_TIMEOUT_MS) {
    private var lastPosition = -1L
    private var lastChangeAt = 0L

    fun reset(nowMs: Long) {
        lastPosition = -1L
        lastChangeAt = nowMs
    }

    /** 返回 true 表示已经卡住（调用方只应处理一次） */
    fun tick(positionMs: Long, nowMs: Long): Boolean {
        if (positionMs != lastPosition) {
            lastPosition = positionMs
            lastChangeAt = nowMs
            return false
        }
        return nowMs - lastChangeAt >= timeoutMs
    }
}

/**
 * 全 App 唯一的视频播放位：弱盒子只有一路硬解，屏保与详情页不同时持有。
 *
 * 选「离开即 release、回来再建」而不是复用一个共享播放器：两处的配置不同（屏保静音、详情要跟随讲解，
 * 循环模式也各按编排设），共用要来回改播放器状态、还要在 TextureView 之间搬画面，容易出一次黑屏；
 * 而两处本来就不会同时在屏幕上（GuideHost 同一时刻只挂屏保或导览），各建各的反而更稳。
 * 这个槽只做一件事：真出现两个（比如转场瞬间）时收掉旧的并留一条日志，保证同一时刻最多一路在解。
 */
class SingleVideoSlot<T : Any> {
    private var holder: T? = null

    /** 申请播放位；返回被挤掉的旧持有者（调用方负责停掉它），没挤掉人为 null */
    fun acquire(owner: T): T? = synchronized(this) {
        val previous = holder
        holder = owner
        if (previous === owner) null else previous
    }

    /** 归还播放位：是当前持有者才清空；已经被顶替的旧播放器归还时不影响新持有者 */
    fun release(owner: T): Boolean = synchronized(this) {
        if (holder === owner) {
            holder = null
            true
        } else {
            false
        }
    }

    val held: T? get() = synchronized(this) { holder }
}
