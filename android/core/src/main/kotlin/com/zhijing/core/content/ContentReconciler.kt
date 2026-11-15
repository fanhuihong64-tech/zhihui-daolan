package com.zhijing.core.content

import com.zhijing.core.activation.DeviceUpkeepTransport
import com.zhijing.core.gateway.TokenProvider
import com.zhijing.core.generated.protocol.DeviceContentDesiredRequest
import com.zhijing.core.generated.protocol.DeviceContentDesiredResponse
import com.zhijing.core.generated.protocol.DeviceContentTrigger
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * 内容对账（docs/历史/M1-实施计划.md §3.5「刷新内容」）：把本机当前内容哈希报给 `device-auth/content`，按面向本机的最新一次下发
 * 得到期望版本。需要更新时 api 已（重新）下发 updateContent 指令、网关会推过来，终端按指令 ID 去重，这里不自己下载。
 *
 * 起因：收到「刷新内容」指令为 command（会把上次失败的本机目标重新下发）；进程里第一次连上为 boot，之后每次重连为 reconnect。
 */
class ContentReconciler(
    private val transport: DeviceUpkeepTransport,
    private val tokens: TokenProvider,
    private val currentHash: () -> String?,
) {
    private val mutex = Mutex()

    @Volatile
    private var booted = false

    /** 一次连上（hello）后的例行对账起因：本进程第一次为 boot，之后为 reconnect */
    fun nextOnlineTrigger(): DeviceContentTrigger =
        if (booted) DeviceContentTrigger.RECONNECT else DeviceContentTrigger.BOOT.also { booted = true }

    suspend fun reconcile(trigger: DeviceContentTrigger): DeviceContentDesiredResponse = mutex.withLock {
        val token = tokens.token(forceNew = false)
        transport.content(DeviceContentDesiredRequest(token.token, currentHash(), trigger))
    }

    /**
     * 「刷新内容」（后台指令或维护页按钮）：对账并把过程报给进度页——检查中 → 已是最新 / 没有发布（结束）或
     * 即将更新 / 排队中（等 updateContent 推过来，下载进度由 [ContentUpdater] 接着报）。查询失败报 reconcile_failed 后原样抛出。
     */
    suspend fun refresh(monitor: ContentSyncMonitor?, trigger: DeviceContentTrigger = DeviceContentTrigger.COMMAND): DeviceContentDesiredResponse {
        monitor?.checking()
        val res = try {
            reconcile(trigger)
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            monitor?.failed(RECONCILE_FAILED, e.message)
            throw e
        }
        monitor?.reconciled(res.state, res.releaseSeq)
        return res
    }

    companion object {
        const val RECONCILE_FAILED = "reconcile_failed"

        /** 「刷新内容」回执的 result：对账结果（state / releaseSeq / commandId），后台据此显示「已是最新」「已开始更新」等 */
        fun resultOf(res: DeviceContentDesiredResponse): JsonObject = buildJsonObject {
            put("state", res.state.name.lowercase())
            put("releaseSeq", res.releaseSeq)
            put("contentHash", res.contentHash)
            put("commandId", res.commandId)
        }
    }
}
