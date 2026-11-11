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
import com.zhijing.hal.PowerScheduler
import com.zhijing.hal.WeeklyPowerRule

/**
 * 定时开关机计划的本地执行（来源：指令下发的计划优先，其次内容包定制里的计划）：计划存本地，按下一次开 / 关事件设闹钟；到点按计划关屏或亮屏，再排下一次。
 * Android 12+ 精确闹钟要权限：有就用精确闹钟，没有退到允许空闲时触发的普通闹钟（可能晚几分钟）。
 *
 * 标准安卓不能定时真关机 / 开机：关机时段是「软关屏」（全黑遮罩吞触摸 + 窗口亮度最低，长连接保持在线）。
 * 主板有定时开关机适配（hal [PowerScheduler]）时，生效的那份计划同时交给主板（[syncHardware]），到点真断电 / 上电。
 */
object PowerAlarms {
    private const val PREFS = "zj_power"
    private const val KEY_PLAN = "plan"
    private const val KEY_PACKAGE_PLAN = "package_plan"

    fun save(context: Context, params: SetPowerScheduleParams?) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (params == null || params.rules.isEmpty()) prefs.remove(KEY_PLAN) else prefs.putString(KEY_PLAN, PowerPlans.encode(params))
        prefs.apply()
    }

    fun load(context: Context): SetPowerScheduleParams? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_PLAN, null)
            ?.let { runCatching { PowerPlans.decode(it) }.getOrNull() }

    /**
     * 内容包定制里的开关机计划（终端定制 power，按项目时区）。与指令下发的计划分开存：
     * 指令计划优先（[PowerPlans.effective]），指令取消后回到内容包的计划。返回是否有变化。
     */
    fun savePackage(context: Context, params: SetPowerScheduleParams?): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val encoded = params?.takeIf { it.rules.isNotEmpty() }?.let(PowerPlans::encode)
        if (prefs.getString(KEY_PACKAGE_PLAN, null) == encoded) return false
        prefs.edit().apply { if (encoded == null) remove(KEY_PACKAGE_PLAN) else putString(KEY_PACKAGE_PLAN, encoded) }.apply()
        return true
    }

    fun loadPackage(context: Context): SetPowerScheduleParams? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_PACKAGE_PLAN, null)
            ?.let { runCatching { PowerPlans.decode(it) }.getOrNull() }

    /**
     * 把此刻生效的计划（指令优先，其次内容包定制）交给主板定时开关机；都没有时清掉主板计划。
     * 指令计划取消后会回到内容包的计划，而不是把主板计划一并清空。主板不支持时返回失败（原因写在异常里），软关屏照常生效。
     */
    fun syncHardware(context: Context, scheduler: PowerScheduler): Result<Unit> {
        if (!scheduler.isSupported) return Result.failure(UnsupportedOperationException(com.zhijing.hal.UnsupportedPowerScheduler.MESSAGE))
        val params = PowerPlans.effective(load(context), loadPackage(context))
        val plan = params?.let { runCatching { PowerPlans.from(it) }.getOrNull() }
        return if (plan == null || plan.rules.isEmpty()) {
            scheduler.clear()
        } else {
            scheduler.apply(plan.zone, plan.rules.map { WeeklyPowerRule(it.days, it.on, it.off) })
        }
    }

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
        val params = PowerPlans.effective(load(context), loadPackage(context))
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
