package com.zhijing.terminal.log

import android.content.Context
import androidx.core.content.edit
import com.zhijing.core.log.LogFiles
import com.zhijing.core.log.LogRetention
import com.zhijing.terminal.BuildConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import timber.log.Timber
import java.io.File
import java.time.Duration
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 终端日志（统一走 Timber）与「动态智能清理」：
 * - debug：只接 [Timber.DebugTree]，日志只进 logcat，开发机不落盘；
 * - release：只接 [FileLogTree]，warn / error / assert 写 `files/logs`，info 以下不写；
 * - 清理：启动时清一次，之后每天零点后清一次；保留上限默认 7 天 / 20 MB（[LogRetention.DEFAULT]），
 *   后台下发的值走 [applyRemote]，写进本机偏好，重启后继续生效。
 *
 * 在 [com.zhijing.terminal.ZhijingApplication.onCreate] 里安装一次即可。
 */
object TerminalLogs {
    private const val PREFS = "zj_log"
    private const val KEY_DAYS = "retentionDays"
    private const val KEY_BYTES = "retentionBytes"

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val started = AtomicBoolean(false)

    @Volatile
    private var persist: ((LogRetention) -> Unit)? = null

    @Volatile
    private var files: LogFiles? = null

    /** 当前生效的保留上限（维护页或以后的后台设置可读） */
    @Volatile
    var retention: LogRetention = LogRetention.DEFAULT
        private set

    fun install(context: Context) {
        if (!started.compareAndSet(false, true)) return
        val app = context.applicationContext
        val store = LogFiles(File(app.filesDir, "logs"))
        files = store
        retention = load(app)
        persist = { value -> save(app, value) }
        if (BuildConfig.DEBUG) {
            Timber.plant(Timber.DebugTree())
            return
        }
        Timber.plant(FileLogTree(store, retention = { retention }))
        scope.launch { pruneDaily(store) }
    }

    /**
     * 后台设定值下发入口（接口先留好，等后台接入）：[maxDays] / [maxBytes] 为 null 表示这一项本次没下发、
     * 保持当前值；越界自动夹到 [LogRetention] 的范围内。写进本机并立刻按新上限清理一次，返回新生效的值。
     */
    fun applyRemote(maxDays: Int? = null, maxBytes: Long? = null): LogRetention {
        val next = LogRetention.of(maxDays ?: retention.maxDays, maxBytes ?: retention.maxBytes)
        retention = next
        persist?.invoke(next)
        files?.let { store -> scope.launch { runCatching { store.prune(next) } } }
        return next
    }

    private suspend fun pruneDaily(store: LogFiles) {
        while (true) {
            runCatching { store.prune(retention) }
            delay(untilNextDay())
        }
    }

    /** 到明天零点后一分钟（下一次清理）；每次循环重算，系统对时后也按新时间走 */
    internal fun untilNextDay(now: ZonedDateTime = ZonedDateTime.now(ZoneId.systemDefault())): Long {
        val zone = now.zone
        val next = now.toLocalDate().plusDays(1).atStartOfDay(zone).plusMinutes(1)
        return Duration.between(now, next).toMillis()
    }

    private fun load(context: Context): LogRetention {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val days = prefs.getInt(KEY_DAYS, LogRetention.DEFAULT_DAYS).takeIf { prefs.contains(KEY_DAYS) }
        val bytes = prefs.getLong(KEY_BYTES, LogRetention.DEFAULT_BYTES).takeIf { prefs.contains(KEY_BYTES) }
        return LogRetention.of(days, bytes)
    }

    private fun save(context: Context, value: LogRetention) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit {
            putInt(KEY_DAYS, value.maxDays)
            putLong(KEY_BYTES, value.maxBytes)
        }
    }
}
