package com.zhijing.core.power

import com.zhijing.core.generated.protocol.SetPowerScheduleParams
import com.zhijing.core.protocol.DeviceProtocol
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

/** 一条规则：哪些星期（ISO 1–7），几点开、几点关（项目时区）。关机早于等于开机表示跨夜，关机落在次日。 */
data class PowerRule(val days: Set<Int>, val on: LocalTime, val off: LocalTime)

data class PowerPlan(val zone: ZoneId, val rules: List<PowerRule>)

enum class PowerEventKind { ON, OFF }

data class PowerEvent(val atMs: Long, val kind: PowerEventKind)

/** 定时开关机计划：指令参数校验、下一次事件、此刻该不该关屏（纯计算，可单测）。 */
object PowerPlans {
    fun from(params: SetPowerScheduleParams): PowerPlan {
        val zone = runCatching { ZoneId.of(params.timezone) }.getOrElse { throw IllegalArgumentException("时区无效：${params.timezone}") }
        val rules = params.rules.map { r ->
            require(r.days.isNotEmpty() && r.days.all { it in 1L..7L }) { "星期应为 1–7" }
            val on = parseTime(r.on)
            val off = parseTime(r.off)
            require(on != off) { "开机与关机时间相同" }
            PowerRule(r.days.map { it.toInt() }.toSet(), on, off)
        }
        return PowerPlan(zone, rules)
    }

    private fun parseTime(value: String): LocalTime =
        runCatching { LocalTime.parse(value) }.getOrElse { throw IllegalArgumentException("时间应为 HH:mm：$value") }

    fun encode(params: SetPowerScheduleParams): String = DeviceProtocol.json.encodeToString(SetPowerScheduleParams.serializer(), params)

    fun decode(text: String): SetPowerScheduleParams = DeviceProtocol.json.decodeFromString(SetPowerScheduleParams.serializer(), text)

    private fun events(plan: PowerPlan, nowMs: Long, fromDay: Long, toDay: Long): List<PowerEvent> {
        val today = Instant.ofEpochMilli(nowMs).atZone(plan.zone).toLocalDate()
        val out = mutableListOf<PowerEvent>()
        for (offset in fromDay..toDay) {
            val date: LocalDate = today.plusDays(offset)
            val iso = date.dayOfWeek.value
            for (rule in plan.rules) {
                if (iso !in rule.days) continue
                out += PowerEvent(date.atTime(rule.on).atZone(plan.zone).toInstant().toEpochMilli(), PowerEventKind.ON)
                val offDate = if (!rule.off.isAfter(rule.on)) date.plusDays(1) else date
                out += PowerEvent(offDate.atTime(rule.off).atZone(plan.zone).toInstant().toEpochMilli(), PowerEventKind.OFF)
            }
        }
        return out
    }

    /**
     * 两个来源的计划取舍：后台对这台设备下发的「定时开关机」指令（有规则）优先；没有时用内容包定制里的开关机计划
     * （终端定制 power，项目 / 设备组 / 单台层合并后）。都没有返回 null（常开）。
     */
    fun effective(command: SetPowerScheduleParams?, fromPackage: SetPowerScheduleParams?): SetPowerScheduleParams? =
        command?.takeIf { it.rules.isNotEmpty() } ?: fromPackage?.takeIf { it.rules.isNotEmpty() }

    /** 下一次开 / 关（严格晚于 now）；没有规则返回 null */
    fun nextEvent(plan: PowerPlan, nowMs: Long): PowerEvent? =
        events(plan, nowMs, -1, 8).filter { it.atMs > nowMs }.minByOrNull { it.atMs }

    /** 此刻按计划应处于关机（关屏）时段 */
    fun isOffAt(plan: PowerPlan, nowMs: Long): Boolean =
        events(plan, nowMs, -8, 0).filter { it.atMs <= nowMs }.maxByOrNull { it.atMs }?.kind == PowerEventKind.OFF
}
