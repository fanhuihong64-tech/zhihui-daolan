package com.zhijing.terminal.device

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import com.zhijing.core.generated.protocol.SetPowerScheduleParams
import com.zhijing.core.power.PowerEvent
import com.zhijing.core.power.PowerPlans

/**
 * 定时开关机计划的本地执行：计划存本地，按下一次开 / 关事件设闹钟；到点按计划关屏或亮屏，再排下一次。
 * Android 12+ 精确闹钟要权限：有就用精确闹钟，没有退到允许空闲时触发的普通闹钟（可能晚几分钟）。
 */
object PowerAlarms {
    private const val PREFS = "zj_power"
    private const val KEY_PLAN = "plan"

    fun save(context: Context, params: SetPowerScheduleParams?) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (params == null || params.rules.isEmpty()) prefs.remove(KEY_PLAN) else prefs.putString(KEY_PLAN, PowerPlans.encode(params))
        prefs.apply()
    }

    fun load(context: Context): SetPowerScheduleParams? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_PLAN, null)
            ?.let { runCatching { PowerPlans.decode(it) }.getOrNull() }

    data class Scheduled(val next: PowerEvent?, val exact: Boolean)

    /** 应用当前时段（关屏 / 亮屏）并排下一次闹钟。没有计划时取消闹钟并亮屏。 */
    @SuppressLint("ScheduleExactAlarm")
    fun reschedule(context: Context, nowMs: Long = System.currentTimeMillis()): Scheduled {
        val am = context.getSystemService(AlarmManager::class.java)
        val pending = PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, PowerAlarmReceiver::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val params = load(context)
        val plan = params?.let { runCatching { PowerPlans.from(it) }.getOrNull() }
        if (plan == null) {
            am.cancel(pending)
            ScreenControl.screenOff.value = false
            return Scheduled(null, false)
        }
        ScreenControl.screenOff.value = PowerPlans.isOffAt(plan, nowMs)
        val next = PowerPlans.nextEvent(plan, nowMs) ?: run {
            am.cancel(pending)
            return Scheduled(null, false)
        }
        val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
        if (exact) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.atMs, pending)
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.atMs, pending)
        }
        return Scheduled(next, exact)
    }
}

class PowerAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        PowerAlarms.reschedule(context.applicationContext)
    }
}
