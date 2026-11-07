package com.zhijing.hal

import java.time.LocalTime
import java.time.ZoneId

/** 每周规则：ISO 星期（1 周一 … 7 周日）、开机与关机时间（[zone] 时区）。关机不晚于开机表示跨夜。 */
data class WeeklyPowerRule(val days: Set<Int>, val powerOn: LocalTime, val powerOff: LocalTime)

/**
 * 硬件定时开关机。标准安卓没有定时开机接口，要靠各家主板 SDK（RK、全志、晶晨等），由 hal 适配插件实现；
 * 默认实现如实报告「不支持」。终端仍会按计划在关机时段关屏（软关屏，见 :app 的 PowerAlarms），后台据回执显示硬件开关机不可用。
 */
interface PowerScheduler {
    val isSupported: Boolean
    fun apply(zone: ZoneId, rules: List<WeeklyPowerRule>): Result<Unit>
    fun clear(): Result<Unit>
}

class UnsupportedPowerScheduler : PowerScheduler {
    override val isSupported: Boolean = false
    override fun apply(zone: ZoneId, rules: List<WeeklyPowerRule>): Result<Unit> = Result.failure(UnsupportedOperationException(MESSAGE))
    override fun clear(): Result<Unit> = Result.failure(UnsupportedOperationException(MESSAGE))

    companion object {
        const val MESSAGE = "当前主板没有定时开关机适配"
    }
}
