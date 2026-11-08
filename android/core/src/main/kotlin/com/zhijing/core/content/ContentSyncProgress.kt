package com.zhijing.core.content

import com.zhijing.core.generated.pkg.UpdateContentProgressVia
import com.zhijing.core.generated.protocol.DeviceContentState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** 下载 / 刷新内容进行到哪一步（终端进度页用；回执仍按契约 [com.zhijing.core.generated.pkg.PackageSyncStage] 报） */
enum class ContentSyncPhase {
    /** 正在问后台应有的版本（刷新内容对账） */
    CHECKING,

    /** 下载包（Range 分段续传） */
    DOWNLOADING,

    /** 一次请求失败，按退避等下一次（已下部分保留） */
    RETRYING,

    /** 整包 SHA-256、签名、内容哈希，然后逐文件校验大小与 SHA-256 */
    VERIFYING,

    /** 等「没人在用」再切换（switchWhen = idle） */
    WAITING_IDLE,

    /** 写进备用槽、翻转指针、自检 */
    SWITCHING,

    /** 已是目标版本 / 已切换 */
    SUCCEEDED,

    /** 失败：旧内容继续可用 */
    FAILED,
}

/** 「刷新内容」对账的结论（进度页文案用） */
enum class RefreshResult {
    /** 已是后台期望的版本 */
    UP_TO_DATE,

    /** 后台还没有发布过面向本机的内容 */
    NO_RELEASE,

    /** 要更新：后台已下发 updateContent，等网关推过来就开始下载 */
    UPDATE_COMING,

    /** 分批下发还没轮到本机 */
    QUEUED,
}

/**
 * 一次下载 / 刷新内容的进度快照。
 *
 * - [bytes] / [total]：当前包已下 / 总字节（续传时从已有字节起算）；
 * - [currentFile]：正在处理的文件：下载阶段是包（`完整包` / `差分包`），校验阶段是包内路径；
 * - [bytesPerSecond] / [remainingSeconds]：最近几秒的平均速度与按它估的剩余时间，样本不够时为 null（界面显示「估算中」）；
 * - [filesChecked] / [filesTotal]：逐文件校验进度；
 * - [attempt] / [retryInMs]：连续失败次数与下次重试前的等待（退避）；
 * - [errorKey]：失败时的错误键（同回执 error.code）；
 * - [refresh]：「刷新内容」对账的结论（只在对账后、开始下载前有）。
 */
data class ContentSyncProgress(
    val phase: ContentSyncPhase,
    val via: UpdateContentProgressVia? = null,
    val releaseSeq: Long? = null,
    val bytes: Long = 0,
    val total: Long = 0,
    val currentFile: String? = null,
    val bytesPerSecond: Long? = null,
    val remainingSeconds: Long? = null,
    val filesChecked: Int = 0,
    val filesTotal: Int = 0,
    val attempt: Int = 0,
    val retryInMs: Long? = null,
    val errorKey: String? = null,
    val message: String? = null,
    val refresh: RefreshResult? = null,
) {
    /** 总进度 0..1：下载占 80%，逐文件校验 15%，切换 5%（按阶段先后单调推进） */
    val fraction: Float
        get() = when (phase) {
            ContentSyncPhase.CHECKING -> 0f
            ContentSyncPhase.DOWNLOADING, ContentSyncPhase.RETRYING -> DOWNLOAD_SHARE * ratio(bytes, total)
            ContentSyncPhase.VERIFYING -> DOWNLOAD_SHARE + VERIFY_SHARE * ratio(filesChecked.toLong(), filesTotal.toLong())
            // 等空闲在逐文件校验之前（预检通过后等，切换时再逐文件校验），停在下载完成处
            ContentSyncPhase.WAITING_IDLE -> DOWNLOAD_SHARE
            ContentSyncPhase.SWITCHING -> DOWNLOAD_SHARE + VERIFY_SHARE + SWITCH_SHARE / 2
            ContentSyncPhase.SUCCEEDED -> 1f
            ContentSyncPhase.FAILED -> 0f
        }

    val finished: Boolean get() = phase == ContentSyncPhase.SUCCEEDED || phase == ContentSyncPhase.FAILED

    companion object {
        const val DOWNLOAD_SHARE = 0.80f
        const val VERIFY_SHARE = 0.15f
        const val SWITCH_SHARE = 0.05f
        const val FILE_FULL = "完整包"
        const val FILE_DELTA = "差分包"

        private fun ratio(a: Long, b: Long): Float = if (b <= 0) 0f else (a.toDouble() / b).coerceIn(0.0, 1.0).toFloat()
    }
}

/**
 * 下载速度：最近 [windowMs] 毫秒内的样本求平均（滑动窗口），据此估剩余时间。
 * 不足 [minSpanMs] 的样本跨度不出数（刚开始或刚续传时速度不可信）。
 */
class SpeedMeter(private val nowMs: () -> Long, private val windowMs: Long = 5_000, private val minSpanMs: Long = 500) {
    private val samples = ArrayDeque<Pair<Long, Long>>()

    /** 记一个样本：此刻已有 [bytes] 字节 */
    @Synchronized
    fun sample(bytes: Long) {
        val now = nowMs()
        // 字节数变少（续传位置回退、换包）：从头计
        if (samples.isNotEmpty() && bytes < samples.last().second) samples.clear()
        samples.addLast(now to bytes)
        while (samples.size > 2 && now - samples.first().first > windowMs) samples.removeFirst()
    }

    /** 失败后重试：等待时间不算进速度 */
    @Synchronized
    fun reset() = samples.clear()

    @Synchronized
    fun bytesPerSecond(): Long? {
        if (samples.size < 2) return null
        val (t0, b0) = samples.first()
        val (t1, b1) = samples.last()
        val span = t1 - t0
        if (span < minSpanMs) return null
        return (b1 - b0) * 1000 / span
    }

    /** 剩余秒数（向上取整）；速度未知或为 0 时为 null */
    fun remainingSeconds(bytes: Long, total: Long): Long? {
        val bps = bytesPerSecond() ?: return null
        if (bps <= 0) return null
        val left = (total - bytes).coerceAtLeast(0)
        return (left + bps - 1) / bps
    }
}

/**
 * 进度汇总：[ContentUpdater] 与「刷新内容」流程往里报，终端进度页订阅 [state]。
 * 只保留最近一次任务的快照；新任务开始时覆盖。
 */
class ContentSyncMonitor(private val nowMs: () -> Long = { System.currentTimeMillis() }) {
    private val _state = MutableStateFlow<ContentSyncProgress?>(null)
    val state: StateFlow<ContentSyncProgress?> = _state
    private val speed = SpeedMeter(nowMs)
    private var lastEmitAt = Long.MIN_VALUE

    val current: ContentSyncProgress? get() = _state.value

    /** 每次变化同步回调（测试与日志用；界面订阅 [state]） */
    @Volatile
    var listener: ((ContentSyncProgress) -> Unit)? = null

    fun checking() = set(ContentSyncProgress(ContentSyncPhase.CHECKING))

    /**
     * 对账结果：已是最新 / 没有发布 → 结束；要更新 / 排队 → 停在「检查」等 updateContent 推过来。
     * updateContent 可能比对账响应先到（网关推送与 HTTP 响应赛跑）：已经开始下载时不回退。
     */
    @Synchronized
    fun reconciled(state: DeviceContentState, releaseSeq: Long?) {
        val phase = _state.value?.phase
        if (phase != null && phase != ContentSyncPhase.CHECKING) return
        set(
            when (state) {
                DeviceContentState.CURRENT -> ContentSyncProgress(ContentSyncPhase.SUCCEEDED, releaseSeq = releaseSeq, refresh = RefreshResult.UP_TO_DATE)
                DeviceContentState.NONE -> ContentSyncProgress(ContentSyncPhase.SUCCEEDED, releaseSeq = releaseSeq, refresh = RefreshResult.NO_RELEASE)
                DeviceContentState.UPDATE -> ContentSyncProgress(ContentSyncPhase.CHECKING, releaseSeq = releaseSeq, refresh = RefreshResult.UPDATE_COMING)
                DeviceContentState.WAITING -> ContentSyncProgress(ContentSyncPhase.CHECKING, releaseSeq = releaseSeq, refresh = RefreshResult.QUEUED)
            },
        )
    }

    fun downloading(via: UpdateContentProgressVia, releaseSeq: Long?, bytes: Long, total: Long, force: Boolean = false) {
        speed.sample(bytes)
        val now = nowMs()
        // 界面每 250 ms 最多刷新一次；开始、结束强制刷新
        if (!force && bytes < total && now - lastEmitAt < UI_TICK_MS && _state.value?.phase == ContentSyncPhase.DOWNLOADING) return
        lastEmitAt = now
        set(
            ContentSyncProgress(
                phase = ContentSyncPhase.DOWNLOADING,
                via = via,
                releaseSeq = releaseSeq,
                bytes = bytes,
                total = total,
                currentFile = fileLabel(via),
                bytesPerSecond = speed.bytesPerSecond(),
                remainingSeconds = speed.remainingSeconds(bytes, total),
            ),
        )
    }

    fun retrying(attempt: Int, delayMs: Long, reason: String) {
        speed.reset()
        val prev = _state.value ?: ContentSyncProgress(ContentSyncPhase.DOWNLOADING)
        set(prev.copy(phase = ContentSyncPhase.RETRYING, attempt = attempt, retryInMs = delayMs, bytesPerSecond = null, remainingSeconds = null, message = reason))
    }

    fun verifying(via: UpdateContentProgressVia, releaseSeq: Long?, total: Long, checked: Int, filesTotal: Int, path: String?) = set(
        ContentSyncProgress(
            phase = ContentSyncPhase.VERIFYING,
            via = via,
            releaseSeq = releaseSeq,
            bytes = total,
            total = total,
            currentFile = path ?: fileLabel(via),
            filesChecked = checked,
            filesTotal = filesTotal,
        ),
    )

    fun waitingIdle(via: UpdateContentProgressVia, releaseSeq: Long?, total: Long) =
        set(ContentSyncProgress(ContentSyncPhase.WAITING_IDLE, via = via, releaseSeq = releaseSeq, bytes = total, total = total))

    fun switching(via: UpdateContentProgressVia, releaseSeq: Long?, total: Long) =
        set(ContentSyncProgress(ContentSyncPhase.SWITCHING, via = via, releaseSeq = releaseSeq, bytes = total, total = total))

    fun succeeded(releaseSeq: Long?) {
        val prev = _state.value
        set(ContentSyncProgress(ContentSyncPhase.SUCCEEDED, via = prev?.via, releaseSeq = releaseSeq, bytes = prev?.total ?: 0, total = prev?.total ?: 0))
    }

    fun failed(errorKey: String, message: String?) {
        val prev = _state.value ?: ContentSyncProgress(ContentSyncPhase.FAILED)
        set(prev.copy(phase = ContentSyncPhase.FAILED, errorKey = errorKey, message = message, bytesPerSecond = null, remainingSeconds = null, retryInMs = null))
    }

    /** 关掉进度页后清空 */
    fun clear() {
        speed.reset()
        set(null)
    }

    private fun set(p: ContentSyncProgress?) {
        _state.value = p
        if (p != null) listener?.invoke(p)
    }

    private fun fileLabel(via: UpdateContentProgressVia) =
        if (via == UpdateContentProgressVia.DELTA) ContentSyncProgress.FILE_DELTA else ContentSyncProgress.FILE_FULL

    companion object {
        const val UI_TICK_MS = 250L
    }
}

/**
 * 失败重试的退避：第 n 次连续失败后等 `base × 2^(n-1)`，不超过 [maxDelayMs]；连续 [maxFailures] 次没有任何进展就放弃。
 * 有进展（多下到了字节）就把失败计数清零——网络时断时续时只要在往前走就一直续传。
 */
data class RetryPolicy(
    val maxFailures: Int = 3,
    val baseDelayMs: Long = 1_000,
    val maxDelayMs: Long = 30_000,
) {
    fun delayFor(failures: Int): Long {
        if (failures <= 0) return 0
        val shift = (failures - 1).coerceAtMost(20)
        return (baseDelayMs shl shift).coerceAtMost(maxDelayMs)
    }
}
