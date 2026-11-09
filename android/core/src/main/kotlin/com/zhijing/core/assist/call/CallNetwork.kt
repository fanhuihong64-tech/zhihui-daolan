package com.zhijing.core.assist.call

/**
 * 通话中的弱网判定与上行信令限速（纯 Kotlin）。阈值与后台 assist-call-policy.ts 的 WEAK_NETWORK 一致：
 * 丢包率超 10% 或往返超 800 毫秒，连续 6 秒 → 降为语音（停发视频 + degrade，不重新协商）。
 */
data class WeakLimits(val lossRatio: Double = 0.1, val rttMs: Double = 800.0, val holdMs: Long = 6_000)

/** getStats 的一笔样本：收到的所有流累计丢包 / 收包（音频 + 视频），当前候选对往返时延（拿不到为 null） */
data class NetSample(val atMs: Long, val packetsLost: Long, val packetsReceived: Long, val rttMs: Double?)

data class WeakState(val prev: NetSample? = null, val badSinceMs: Long? = null)

data class WeakResult(val state: WeakState, val loss: Double?, val weak: Boolean)

object WeakNetwork {
    val LIMITS = WeakLimits()

    /** 喂一笔样本：和上一笔的差值算这一段丢包率；坏的状态持续 holdMs 才判弱网，中间好一次就重新计时 */
    fun step(s: WeakState, sample: NetSample, limits: WeakLimits = LIMITS): WeakResult {
        var loss: Double? = null
        val prev = s.prev
        if (prev != null) {
            val lost = (sample.packetsLost - prev.packetsLost).coerceAtLeast(0)
            val got = (sample.packetsReceived - prev.packetsReceived).coerceAtLeast(0)
            if (lost + got > 0) loss = lost.toDouble() / (lost + got)
        }
        val bad = (loss != null && loss > limits.lossRatio) || (sample.rttMs != null && sample.rttMs > limits.rttMs)
        val badSince = if (bad) s.badSinceMs ?: sample.atMs else null
        return WeakResult(WeakState(sample, badSince), loss, badSince != null && sample.atMs - badSince >= limits.holdMs)
    }

    /**
     * getStats 条目（已摊平成字段表）→ 样本，与后台 sampleFromStats 同规则：
     * inbound-rtp 累加 packetsLost / packetsReceived；succeeded 的 candidate-pair 取 currentRoundTripTime（秒），
     * 优先 nominated / selected；都没有时用 remote-inbound-rtp 的 roundTripTime。
     */
    fun sample(reports: Iterable<StatsEntry>, atMs: Long): NetSample {
        var lost = 0L
        var received = 0L
        var rtt: Double? = null
        var fallback: Double? = null
        for (r in reports) {
            when (r.type) {
                "inbound-rtp" -> {
                    lost += (r.number("packetsLost") ?: 0.0).toLong().coerceAtLeast(0)
                    received += (r.number("packetsReceived") ?: 0.0).toLong()
                }
                "candidate-pair" -> {
                    if (r.members["state"] != "succeeded") continue
                    val v = r.number("currentRoundTripTime") ?: continue
                    if (r.members["nominated"] == true || r.members["selected"] == true) rtt = v * 1000 else if (fallback == null) fallback = v * 1000
                }
                "remote-inbound-rtp" -> if (fallback == null) r.number("roundTripTime")?.let { fallback = it * 1000 }
            }
        }
        return NetSample(atMs, lost, received, rtt ?: fallback)
    }
}

/** 一条 getStats 报告：类型 + 成员（数值、字符串、布尔，原样） */
data class StatsEntry(val type: String, val members: Map<String, Any?>) {
    fun number(key: String): Double? = when (val v = members[key]) {
        is Number -> v.toDouble().takeIf { it.isFinite() }
        else -> null
    }
}

/**
 * 上行信令令牌桶：网关对每个会话限 20 条 / 秒（突发 40），超出的直接丢弃。候选一下子冒出十几条很常见，
 * 这里按 15 条 / 秒、突发 30 留余量排队发。[reserve] 返回还要等多少毫秒才能发这一条（已预占令牌）。
 */
class SignalPacer(private val ratePerSec: Double = 15.0, private val burst: Double = 30.0) {
    private var tokens = burst
    private var lastMs: Long? = null

    @Synchronized
    fun reserve(nowMs: Long): Long {
        val last = lastMs
        if (last != null && nowMs > last) tokens = (tokens + (nowMs - last) * ratePerSec / 1000.0).coerceAtMost(burst)
        lastMs = maxOf(nowMs, last ?: nowMs)
        tokens -= 1.0
        if (tokens >= 0) return 0
        return kotlin.math.ceil(-tokens * 1000.0 / ratePerSec).toLong()
    }
}
