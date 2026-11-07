package com.zhijing.hal

import java.time.LocalTime

/** 每天的开关机时间。 */
data class PowerSchedule(val powerOn: LocalTime, val powerOff: LocalTime)

/**
 * 定时开关机。标准安卓没有定时开机接口，要靠各家主板 SDK（RK、全志、晶晨等），
 * 由 hal 适配插件实现；默认实现如实报告「不支持」，上层据此在后台显示该设备不能排期。
 */
interface PowerScheduler {
    val isSupported: Boolean
    fun apply(schedule: PowerSchedule): Result<Unit>
    fun clear(): Result<Unit>
}

class UnsupportedPowerScheduler : PowerScheduler {
    override val isSupported: Boolean = false
    override fun apply(schedule: PowerSchedule): Result<Unit> = Result.failure(UnsupportedOperationException(MESSAGE))
    override fun clear(): Result<Unit> = Result.failure(UnsupportedOperationException(MESSAGE))

    private companion object {
        const val MESSAGE = "当前主板没有定时开关机适配"
    }
}
