package com.zhijing.core.assist.call

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CallNetworkTest {
    @Test
    fun lossIsComputedFromDeltas() {
        var r = WeakNetwork.step(WeakState(), NetSample(0, 100, 900, null))
        assertNull(r.loss) // 第一笔没有差值
        r = WeakNetwork.step(r.state, NetSample(1000, 111, 989, null))
        assertEquals(0.11, r.loss!!, 1e-9)
        assertEquals(1000L, r.state.badSinceMs)
        assertFalse(r.weak)
        // 没有新包：丢包率未知，不算坏
        r = WeakNetwork.step(r.state, NetSample(2000, 111, 989, null))
        assertNull(r.loss)
        assertNull(r.state.badSinceMs)
    }

    @Test
    fun exactlyAtThresholdIsNotBad() {
        var r = WeakNetwork.step(WeakState(), NetSample(0, 0, 0, 800.0))
        assertNull(r.state.badSinceMs)
        r = WeakNetwork.step(r.state, NetSample(1000, 10, 90, 800.0))
        assertNull(r.state.badSinceMs)
    }

    @Test
    fun sampleReadsStatsLikeAdmin() {
        val s = WeakNetwork.sample(
            listOf(
                StatsEntry("inbound-rtp", mapOf("kind" to "audio", "packetsLost" to 3, "packetsReceived" to 97L)),
                StatsEntry("inbound-rtp", mapOf("kind" to "video", "packetsLost" to -1, "packetsReceived" to 400.0)),
                StatsEntry("candidate-pair", mapOf("state" to "succeeded", "currentRoundTripTime" to 0.4)),
                StatsEntry("candidate-pair", mapOf("state" to "succeeded", "nominated" to true, "currentRoundTripTime" to 0.12)),
                StatsEntry("candidate-pair", mapOf("state" to "failed", "nominated" to true, "currentRoundTripTime" to 9.0)),
                StatsEntry("remote-inbound-rtp", mapOf("roundTripTime" to 2.0)),
            ),
            5_000,
        )
        assertEquals(NetSample(5_000, 3, 497, 120.0), s)
        // 没有选中的候选对：退到第一个 succeeded，再退到 remote-inbound-rtp
        assertEquals(400.0, WeakNetwork.sample(listOf(StatsEntry("candidate-pair", mapOf("state" to "succeeded", "currentRoundTripTime" to 0.4))), 0).rttMs!!, 1e-9)
        assertEquals(250.0, WeakNetwork.sample(listOf(StatsEntry("remote-inbound-rtp", mapOf("roundTripTime" to 0.25))), 0).rttMs!!, 1e-9)
        assertNull(WeakNetwork.sample(listOf(StatsEntry("inbound-rtp", mapOf("packetsLost" to Double.NaN))), 0).rttMs)
    }

    @Test
    fun pacerAllowsBurstThenSpaces() {
        val p = SignalPacer(ratePerSec = 10.0, burst = 3.0)
        assertEquals(0L, p.reserve(0))
        assertEquals(0L, p.reserve(0))
        assertEquals(0L, p.reserve(0))
        assertEquals(100L, p.reserve(0))
        assertEquals(200L, p.reserve(0))
        // 1 秒后补回令牌（不超过突发上限）
        assertEquals(0L, p.reserve(1_300))
        assertEquals(0L, p.reserve(1_300))
        assertEquals(0L, p.reserve(1_300))
        assertTrue(p.reserve(1_300) > 0)
    }

    @Test
    fun dataParsing() {
        fun o(s: String) = Json.parseToJsonElement(s).jsonObject
        assertEquals(3600L, CallData.ttlSeconds(o("""{"ttlSeconds":3600}""")))
        assertTrue(CallData.iceServers(o("""{"iceServers":"bad"}""")).isEmpty())
        assertTrue(CallData.iceServers(o("""{"iceServers":[{"nope":1}]}""")).isEmpty())
        assertEquals(listOf("stun:stun.example.test:3478"), CallData.iceServers(o("""{"iceServers":[{"urls":["stun:stun.example.test:3478"]}]}""")).single().urls)
        assertEquals("x", CallData.offerSdp(o("""{"sdp":"x"}""")))
        assertNull(CallData.offerSdp(o("""{"type":"offer","sdp":""}""")))
        assertNull(CallData.candidate(o("""{"candidate":"c"}""")))
        assertEquals(IceCandidateData("c", null, 2), CallData.candidate(o("""{"candidate":"c","sdpMid":null,"sdpMLineIndex":2}""")))
        assertEquals("weak_network", CallData.reason(CallData.withReason("weak_network")))
        assertEquals(
            """{"candidate":"c","sdpMid":null,"sdpMLineIndex":2}""",
            CallData.candidate(IceCandidateData("c", null, 2)).toString(),
        )
    }
}
