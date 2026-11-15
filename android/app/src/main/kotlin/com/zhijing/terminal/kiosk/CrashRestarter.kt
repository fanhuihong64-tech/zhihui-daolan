package com.zhijing.terminal.kiosk

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.annotation.SuppressLint
import android.os.Process
import android.os.SystemClock
import androidx.core.content.edit
import com.zhijing.terminal.MainActivity
import kotlin.system.exitProcess

/**
 * 崩溃自动重启（骨架）：未捕获异常时记一笔时间，2 秒后用闹钟拉起 [MainActivity]，然后结束进程。
 * 防崩溃循环：[CrashLoopGuard] 判定 60 秒内第 3 次崩溃时不再自动拉起（看门狗同样会拉起，仍循环崩溃时由后台健康告警暴露）。
 */
object CrashRestarter {
    private const val PREFS = "zj_crash"
    private const val KEY_TIMES = "times"
    private const val RESTART_DELAY_MS = 2_000L

    fun install(context: Context) {
        val app = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            runCatching { onCrash(app) }
            if (previous != null) {
                previous.uncaughtException(thread, error)
            } else {
                Process.killProcess(Process.myPid())
                exitProcess(10)
            }
        }
    }

    @SuppressLint("ScheduleExactAlarm")
    private fun onCrash(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val history = prefs.getString(KEY_TIMES, "").orEmpty()
            .split(',').mapNotNull { it.toLongOrNull() }
        val decision = CrashLoopGuard.record(history, now)
        prefs.edit(commit = true) { putString(KEY_TIMES, decision.history.joinToString(",")) }
        if (!decision.restart) return

        val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val pending = PendingIntent.getActivity(
            context,
            0,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_CANCEL_CURRENT,
        )
        val am = context.getSystemService(AlarmManager::class.java)
        val at = SystemClock.elapsedRealtime() + RESTART_DELAY_MS
        // 有精确闹钟权限就用精确闹钟（准时 2 秒后拉起），否则普通闹钟（可能延后）；看门狗进程也会在 3 秒内发现主进程不在
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()) {
            am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pending)
        } else {
            am.set(AlarmManager.ELAPSED_REALTIME, at, pending)
        }
    }
}

/** 崩溃循环判定（纯逻辑，便于单测）。 */
object CrashLoopGuard {
    const val WINDOW_MS = 60_000L
    const val MAX_RESTARTS_IN_WINDOW = 2

    data class Decision(val restart: Boolean, val history: List<Long>)

    fun record(history: List<Long>, now: Long): Decision {
        val recent = history.filter { now - it in 0 until WINDOW_MS } + now
        return Decision(restart = recent.size <= MAX_RESTARTS_IN_WINDOW, history = recent)
    }
}
