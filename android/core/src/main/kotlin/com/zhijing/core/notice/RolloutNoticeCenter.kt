package com.zhijing.core.notice

import com.zhijing.core.content.ContentSyncPhase
import com.zhijing.core.content.ContentSyncProgress
import com.zhijing.core.generated.pkg.UpdateContentNoticeKind as ContentNoticeKind
import com.zhijing.core.generated.pkg.UpdateContentParams
import com.zhijing.core.generated.protocol.UpdateContentNoticeKind as GatewayNoticeKind
import com.zhijing.core.generated.protocol.RolloutNoticePayload
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * 提示条上的一句话（B3-5 下发即通知）：
 * - [Downloading]：有新内容正在更新 · ZJ1.N（下载中带百分比，还不知道时 percent 为 null）；
 * - [Ready]：新内容已就绪，空闲时自动切换（switchWhen = idle、校验已通过）；
 * - [Done]：已更新到 ZJ1.N（3 秒后从游客界面撤下）；
 * - [Failed]：失败只在维护页显示，游客界面不打扰。
 * [quiet] 为 true 的小更新（设备层差分）不出现在游客界面，只进维护页。
 */
sealed interface RolloutNoticeView {
    val versionLabel: String?
    val quiet: Boolean

    data class Downloading(override val versionLabel: String?, override val quiet: Boolean, val percent: Int?) : RolloutNoticeView
    data class Ready(override val versionLabel: String?, override val quiet: Boolean) : RolloutNoticeView
    data class Done(override val versionLabel: String?, override val quiet: Boolean) : RolloutNoticeView
    data class Failed(override val versionLabel: String?, override val quiet: Boolean, val errorKey: String?) : RolloutNoticeView
}

/** 内容版本号的口径与后台一致（第 N 个内容版本 = ZJ1.N，见 docs/版本与发布规范.md §1）。 */
fun contentVersionLabel(seq: Long): String = "ZJ1.$seq"

/**
 * 下发提示条的状态机（docs/历史/App适配清单.md 的 B3-5 节）：
 * - 两个入口：网关下行的 `rollout.notice`（下发一开始就发，含后批）与 `command(updateContent)` 里可选的 `notice`；
 * - 进度跟 [ContentSyncMonitor] 的 [ContentSyncProgress] 走：下载中 → 百分比，等空闲（已校验）→ 就绪，切完 → 已更新；
 * - 设置类指令（音量、亮度、开关机）一律不弹；`notice` 缺失按 content、非 quiet；
 * - 游客界面（[guest]）不显示 quiet 与失败；维护页（[maintenance]）全看得到；
 * - 提示真的显示出来时回一次「已显示」（[onShown]，带 rolloutId；同一单只回一次）。
 *
 * 方法都可能从网关线程与界面线程调用，统一加锁；状态变化经 StateFlow 通知界面。
 */
class RolloutNoticeCenter(
    private val nowMs: () -> Long = { System.currentTimeMillis() },
    private val doneHoldMs: Long = DONE_HOLD_MS,
) {
    private data class Active(
        val rolloutId: String?,
        val versionLabel: String?,
        val quiet: Boolean,
        val ready: Boolean = false,
    )

    private var active: Active? = null
    private var percent: Int? = null
    private var done: RolloutNoticeView.Done? = null
    private var doneAtMs = 0L
    private var failed: RolloutNoticeView.Failed? = null

    private val _guest = MutableStateFlow<RolloutNoticeView?>(null)
    val guest: StateFlow<RolloutNoticeView?> = _guest.asStateFlow()

    private val _maintenance = MutableStateFlow<RolloutNoticeView?>(null)
    val maintenance: StateFlow<RolloutNoticeView?> = _maintenance.asStateFlow()

    /** 「提示已显示」的回执口（TerminalController 接到网关）；同一 rolloutId 只调一次 */
    @Volatile
    var onShown: ((String) -> Unit)? = null

    private val shown = mutableSetOf<String>()

    /** 网关下行 `rollout.notice`：下发一开始就到的提示 */
    @Synchronized
    fun onRolloutNotice(p: RolloutNoticePayload) {
        if (p.kind == GatewayNoticeKind.SETTINGS) return
        val label = p.versionLabel.trim().ifEmpty { null }
        val same = active?.let { it.rolloutId == p.rolloutId && it.versionLabel == label && it.quiet == p.quiet } == true
        if (!same) {
            active = Active(p.rolloutId, label, p.quiet)
            percent = null
            done = null
            failed = null
        }
        publish()
    }

    /** `command(updateContent)` 里的可选 notice：缺失按 content、非 quiet */
    @Synchronized
    fun onUpdateContent(p: UpdateContentParams) {
        val kind = p.notice?.kind ?: ContentNoticeKind.CONTENT
        if (kind == ContentNoticeKind.SETTINGS) return
        val label = p.notice?.versionLabel?.trim()?.ifEmpty { null } ?: contentVersionLabel(p.releaseSeq)
        val quiet = p.notice?.quiet ?: false
        val current = active
        if (current != null && current.versionLabel == label) {
            // 同一次下发：保留已收到的 rolloutId（回执用）与下载进度，只按指令口径修正 quiet
            active = current.copy(quiet = current.quiet || quiet)
        } else {
            percent = null
            done = null
            failed = null
            active = Active(p.rolloutId.ifBlank { null }, label, quiet)
        }
        publish()
    }

    /** 内容下载 / 校验 / 切换的进度（来自 [ContentSyncMonitor]） */
    @Synchronized
    fun onProgress(p: ContentSyncProgress) {
        val current = active ?: return
        when (p.phase) {
            ContentSyncPhase.DOWNLOADING, ContentSyncPhase.RETRYING -> {
                percent = percentOf(p)
                done = null
                failed = null
            }
            ContentSyncPhase.VERIFYING, ContentSyncPhase.SWITCHING -> percent = 100
            ContentSyncPhase.WAITING_IDLE -> {
                percent = 100
                active = current.copy(ready = true)
            }
            ContentSyncPhase.SUCCEEDED -> {
                val label = current.versionLabel ?: p.releaseSeq?.let(::contentVersionLabel)
                done = RolloutNoticeView.Done(label, current.quiet)
                doneAtMs = nowMs()
                active = null
                percent = null
                failed = null
            }
            ContentSyncPhase.FAILED -> {
                failed = RolloutNoticeView.Failed(current.versionLabel, current.quiet, p.errorKey)
                active = null
                percent = null
                done = null
            }
            ContentSyncPhase.CHECKING -> return
        }
        publish()
    }

    /** 已更新的那句话到点撤下（界面按 [doneHoldMs] 调一次，或周期性调） */
    @Synchronized
    fun tick() {
        if (done != null && expired()) publish()
    }

    /** 维护页读当前提示（含 quiet 与失败） */
    val current: RolloutNoticeView? get() = maintenance.value

    @Synchronized
    private fun publish() {
        val view = render()
        _maintenance.value = view
        // 失败也要给游客一个结果（原因 + 正在自动重试），不能静悄悄消失
        val guest = view?.takeIf { !it.quiet && !(it is RolloutNoticeView.Done && expired()) }
        _guest.value = guest
        if (guest != null && guest !is RolloutNoticeView.Done) {
            active?.rolloutId?.let { id ->
                if (shown.add(id)) onShown?.invoke(id)
            }
        }
    }

    private fun render(): RolloutNoticeView? {
        failed?.let { return it }
        done?.let { return it }
        val current = active ?: return null
        return when {
            current.ready -> RolloutNoticeView.Ready(current.versionLabel, current.quiet)
            else -> RolloutNoticeView.Downloading(current.versionLabel, current.quiet, percent)
        }
    }

    private fun expired(): Boolean = done != null && nowMs() - doneAtMs >= doneHoldMs

    private fun percentOf(p: ContentSyncProgress): Int? =
        if (p.total > 0) ((p.bytes * 100) / p.total).toInt().coerceIn(0, 100) else null

    companion object {
        /** 「已更新到 ZJ1.N」在游客界面停留的时长 */
        const val DONE_HOLD_MS = 3_000L
    }
}
