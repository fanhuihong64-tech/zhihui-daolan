package com.zhijing.core.assist.call

import com.zhijing.core.generated.protocol.AssistSignalKind
import com.zhijing.core.generated.protocol.AssistSignalPayload
import com.zhijing.core.generated.protocol.AssistSignalPayloadMedia
import com.zhijing.core.protocol.DeviceProtocol
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CallMachineTest {
    private val req = "0190f0e0-0000-7000-8000-000000000001"
    private val ringId = "0190f0e0-0000-7000-8000-0000000000a1"
    private val call1 = "0190f0e0-0000-7000-8000-0000000000c1"
    private val call2 = "0190f0e0-0000-7000-8000-0000000000c2"
    private val full = LocalMedia(camera = true, microphone = true, speaker = true)
    private var local = full
    private var now = 1_000_000L

    private fun obj(s: String): JsonObject = Json.parseToJsonElement(s).jsonObject

    private fun sig(kind: AssistSignalKind, callId: String, media: AssistSignalPayloadMedia = AssistSignalPayloadMedia.VIDEO, data: String? = null, requestId: String = req) =
        CallEvent.Signal(AssistSignalPayload(requestId, callId, kind, media, data?.let { obj(it) }))

    private val ringData = """{"iceServers":[{"urls":["turn:turn.example.test:3478"],"username":"u","credential":"c"},{"urls":[]}],"ttlSeconds":3600}"""
    private val offerData = """{"type":"offer","sdp":"v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n"}"""

    private fun step(s: CallState, e: CallEvent): Transition = CallMachine.reduce(s, e, now, { local })

    private fun sends(t: Transition) = t.effects.filterIsInstance<CallEffect.Send>().map { it.payload }

    /** ring → offer → answer → ICE 连上 */
    private fun active(media: AssistSignalPayloadMedia = AssistSignalPayloadMedia.VIDEO): CallState {
        var s = step(CallState(), sig(AssistSignalKind.RING, ringId, media, ringData)).state
        s = step(s, sig(AssistSignalKind.OFFER, call1, media, offerData)).state
        s = step(s, CallEvent.AnswerReady(call1, "v=0 answer")).state
        return step(s, CallEvent.Ice(call1, IceState.CONNECTED)).state
    }

    @Test
    fun ringIsOnlyAReminderAndKeepsIceServers() {
        val t = step(CallState(), sig(AssistSignalKind.RING, ringId, data = ringData))
        assertEquals(CallPhase.RINGING, t.state.phase)
        assertNull(t.state.callId)
        assertTrue(t.effects.isEmpty())
        assertEquals(listOf("turn:turn.example.test:3478"), t.state.iceServers.single().urls)
        assertEquals("u", t.state.iceServers.single().username)
        // 同一个 ring 重复送达不再响
        val again = step(t.state.copy(phase = CallPhase.IDLE), sig(AssistSignalKind.RING, ringId, data = ringData))
        assertEquals(CallPhase.IDLE, again.state.phase)
    }

    @Test
    fun offerUsesItsOwnCallIdAndRingIceThenAnswers() {
        val rung = step(CallState(), sig(AssistSignalKind.RING, ringId, data = ringData)).state
        val t = step(rung, sig(AssistSignalKind.OFFER, call1, data = offerData))
        assertEquals(CallPhase.OFFERED, t.state.phase)
        assertEquals(call1, t.state.callId)
        val start = t.effects.filterIsInstance<CallEffect.StartPeer>().single()
        assertEquals(call1, start.callId)
        assertEquals(MediaPlan(sendAudio = true, sendVideo = true, recvVideo = true), start.plan)
        assertEquals(1, start.iceServers.size)
        assertTrue(start.offerSdp.startsWith("v=0"))

        val a = step(t.state, CallEvent.AnswerReady(call1, "v=0 answer"))
        assertEquals(CallPhase.ANSWERED, a.state.phase)
        val out = sends(a).single()
        assertEquals(AssistSignalKind.ANSWER, out.kind)
        assertEquals(call1, out.callId)
        assertEquals(req, out.requestId)
        assertEquals("answer", out.data!!["type"]!!.jsonPrimitive.content)
        assertEquals("v=0 answer", out.data["sdp"]!!.jsonPrimitive.content)

        val c = step(a.state, CallEvent.Ice(call1, IceState.CONNECTED))
        assertEquals(CallPhase.ACTIVE, c.state.phase)
        assertEquals(now, c.state.connectedAtMs)
    }

    @Test
    fun offerWithoutRingStillAnswersWithNoIceServers() {
        val t = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData))
        assertEquals(CallPhase.OFFERED, t.state.phase)
        assertTrue(t.effects.filterIsInstance<CallEffect.StartPeer>().single().iceServers.isEmpty())
    }

    @Test
    fun ringIceFromAnotherRequestIsNotUsed() {
        val rung = step(CallState(), sig(AssistSignalKind.RING, ringId, data = ringData, requestId = "0190f0e0-0000-7000-8000-000000000099")).state
        val t = step(rung, sig(AssistSignalKind.OFFER, call1, data = offerData))
        assertTrue(t.effects.filterIsInstance<CallEffect.StartPeer>().single().iceServers.isEmpty())
    }

    @Test
    fun offerWithoutSdpIsIgnored() {
        val t = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = """{"type":"answer","sdp":"x"}"""))
        assertEquals(CallPhase.IDLE, t.state.phase)
        assertEquals(CallPhase.IDLE, step(CallState(), sig(AssistSignalKind.OFFER, call1, data = null)).state.phase)
    }

    @Test
    fun voiceTierTerminalOnlyReceivesVideo() {
        local = full.copy(camera = false)
        val t = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData))
        assertEquals(MediaPlan(sendAudio = true, sendVideo = false, recvVideo = true), t.state.plan)
        assertTrue(t.effects.none { it is CallEffect.Report })
    }

    @Test
    fun voiceCallHasNoVideoEvenWithCamera() {
        val t = step(CallState(), sig(AssistSignalKind.OFFER, call1, AssistSignalPayloadMedia.VOICE, offerData))
        assertEquals(MediaPlan(sendAudio = true, sendVideo = false, recvVideo = false), t.state.plan)
        assertFalse(t.state.videoOn)
    }

    @Test
    fun cameraWithoutPermissionDegradesToReceiveAndReports() {
        local = full.copy(cameraPermission = false)
        val t = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData))
        assertEquals(MediaPlan(sendAudio = true, sendVideo = false, recvVideo = true), t.state.plan)
        assertEquals(MediaIssue.CAMERA_PERMISSION, t.effects.filterIsInstance<CallEffect.Report>().single().issue)
        assertTrue(t.effects.any { it is CallEffect.StartPeer })
    }

    @Test
    fun noMicrophoneSpeakerOrPermissionRefusesWithHangup() {
        for ((media, issue) in listOf(
            full.copy(microphone = false) to MediaIssue.NO_MICROPHONE,
            full.copy(speaker = false) to MediaIssue.NO_SPEAKER,
            full.copy(microphonePermission = false) to MediaIssue.MICROPHONE_PERMISSION,
        )) {
            local = media
            val t = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData))
            assertEquals(CallPhase.ENDED, t.state.phase)
            assertEquals(CallEndReason.NO_MEDIA, t.state.endReason)
            assertTrue(t.effects.none { it is CallEffect.StartPeer || it is CallEffect.Release })
            assertEquals(issue, t.effects.filterIsInstance<CallEffect.Report>().single().issue)
            val out = sends(t).single()
            assertEquals(AssistSignalKind.HANGUP, out.kind)
            assertEquals(call1, out.callId)
            assertEquals("no_media", out.data!!["reason"]!!.jsonPrimitive.content)
            // 同一个 offer 再来不再处理
            assertEquals(t.state, step(t.state, sig(AssistSignalKind.OFFER, call1, data = offerData)).state)
        }
    }

    @Test
    fun candidatesFlowBothWaysOnlyForCurrentCall() {
        val s = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData)).state
        val remote = step(s, sig(AssistSignalKind.CANDIDATE, call1, data = """{"candidate":"candidate:1 1 udp 1 10.0.0.2 5000 typ host","sdpMid":"0","sdpMLineIndex":0}"""))
        assertEquals(IceCandidateData("candidate:1 1 udp 1 10.0.0.2 5000 typ host", "0", 0), remote.effects.filterIsInstance<CallEffect.AddRemoteCandidate>().single().candidate)
        // 旧 callId、空候选（收完标记）都忽略
        assertTrue(step(s, sig(AssistSignalKind.CANDIDATE, call2, data = """{"candidate":"candidate:1","sdpMid":"0","sdpMLineIndex":0}""")).effects.isEmpty())
        assertTrue(step(s, sig(AssistSignalKind.CANDIDATE, call1, data = """{"candidate":"","sdpMid":"0","sdpMLineIndex":0}""")).effects.isEmpty())

        val up = sends(step(s, CallEvent.LocalCandidate(call1, IceCandidateData("candidate:2", null, 1)))).single()
        assertEquals(AssistSignalKind.CANDIDATE, up.kind)
        assertEquals("candidate:2", up.data!!["candidate"]!!.jsonPrimitive.content)
        assertEquals("1", up.data["sdpMLineIndex"]!!.jsonPrimitive.content)
        assertTrue(step(s, CallEvent.LocalCandidate(call2, IceCandidateData("candidate:2", "0", 0))).effects.isEmpty())
        // 空闲时的候选不发
        assertTrue(step(CallState(), CallEvent.LocalCandidate(call1, IceCandidateData("c", "0", 0))).effects.isEmpty())
    }

    @Test
    fun remoteHangupReleasesWithoutEchoAndIgnoresOldCallId() {
        val s = active()
        assertEquals(s, step(s, sig(AssistSignalKind.HANGUP, call2, data = """{"reason":"local"}""")).state)
        val t = step(s, sig(AssistSignalKind.HANGUP, call1, data = """{"reason":"local"}"""))
        assertEquals(CallPhase.ENDED, t.state.phase)
        assertEquals(CallEndReason.REMOTE, t.state.endReason)
        assertEquals(listOf(CallEffect.Release(call1)), t.effects)
        // 挂断后旧 callId 的 offer / candidate 一律忽略
        val late = step(t.state, sig(AssistSignalKind.OFFER, call1, data = offerData))
        assertEquals(t.state, late.state)
        assertTrue(late.effects.isEmpty())
    }

    @Test
    fun localHangupSendsHangupAndReleases() {
        val s = active()
        val t = step(s, CallEvent.Hangup(CallEndReason.LOCAL))
        assertEquals(CallPhase.ENDED, t.state.phase)
        val out = sends(t).single()
        assertEquals(AssistSignalKind.HANGUP, out.kind)
        assertEquals("local", out.data!!["reason"]!!.jsonPrimitive.content)
        assertTrue(CallEffect.Release(call1) in t.effects)
        assertFalse(t.state.live)
    }

    @Test
    fun hangupWhileRingingNeedsNoSignal() {
        val rung = step(CallState(), sig(AssistSignalKind.RING, ringId, data = ringData)).state
        val t = step(rung, CallEvent.Hangup(CallEndReason.CLOSED))
        assertEquals(CallPhase.ENDED, t.state.phase)
        assertTrue(t.effects.isEmpty())
        // 管理员在发 offer 前放弃：同一张单的 hangup（callId 是管理员的，没见过）也结束响铃
        val r = step(rung, sig(AssistSignalKind.HANGUP, call1))
        assertEquals(CallPhase.ENDED, r.state.phase)
        assertTrue(call1 in r.state.endedCallIds)
        assertEquals(CallPhase.RINGING, step(rung, sig(AssistSignalKind.HANGUP, call1, requestId = "0190f0e0-0000-7000-8000-000000000099")).state.phase)
    }

    @Test
    fun newOfferReplacesLiveCall() {
        val s = active()
        val t = step(s, sig(AssistSignalKind.OFFER, call2, data = offerData))
        assertEquals(CallPhase.OFFERED, t.state.phase)
        assertEquals(call2, t.state.callId)
        val hang = sends(t).single()
        assertEquals(call1, hang.callId)
        assertEquals("replaced", hang.data!!["reason"]!!.jsonPrimitive.content)
        assertEquals(CallEffect.Release(call1), t.effects[1])
        assertTrue(t.effects.last() is CallEffect.StartPeer)
        assertEquals(1, (t.effects.last() as CallEffect.StartPeer).iceServers.size)
        // 重复的 offer（同 callId）不重建
        assertTrue(step(t.state, sig(AssistSignalKind.OFFER, call2, data = offerData)).effects.isEmpty())
        // 通话中不被 ring 打断
        assertEquals(t.state, step(t.state, sig(AssistSignalKind.RING, "0190f0e0-0000-7000-8000-0000000000a2", data = ringData)).state)
    }

    @Test
    fun remoteDegradeStopsVideoOnceWithoutRenegotiation() {
        val s = active()
        val t = step(s, sig(AssistSignalKind.DEGRADE, call1, AssistSignalPayloadMedia.VOICE, """{"reason":"weak_network"}"""))
        assertEquals(DegradeBy.REMOTE, t.state.degraded)
        assertEquals(listOf(CallEffect.StopVideo(call1)), t.effects)
        assertFalse(t.state.videoOn)
        assertTrue(step(t.state, sig(AssistSignalKind.DEGRADE, call1)).effects.isEmpty())
        // 语音通话收到 degrade 不用动
        assertTrue(step(active(AssistSignalPayloadMedia.VOICE), sig(AssistSignalKind.DEGRADE, call1)).effects.isEmpty())
        // 旧 callId 的 degrade 忽略
        assertTrue(step(s, sig(AssistSignalKind.DEGRADE, call2)).effects.isEmpty())
    }

    @Test
    fun weakNetworkForSixSecondsSendsDegrade() {
        var s = active()
        var lost = 0L
        var got = 0L
        var degrade: Transition? = null
        for (i in 0..7) {
            now += 1000
            lost += 20
            got += 80 // 每秒丢 20%
            val t = step(s, CallEvent.Stats(call1, NetSample(now, lost, got, 50.0)))
            s = t.state
            if (t.effects.isNotEmpty() && degrade == null) degrade = t.also { assertEquals(7, i) }
        }
        val d = degrade!!
        assertEquals(CallEffect.StopVideo(call1), d.effects[0])
        val out = (d.effects[1] as CallEffect.Send).payload
        assertEquals(AssistSignalKind.DEGRADE, out.kind)
        assertEquals(AssistSignalPayloadMedia.VOICE, out.media)
        assertEquals("weak_network", out.data!!["reason"]!!.jsonPrimitive.content)
        assertEquals(DegradeBy.LOCAL, s.degraded)
        // 降级后挂断的 media 也是 voice
        assertEquals(AssistSignalPayloadMedia.VOICE, sends(step(s, CallEvent.Hangup(CallEndReason.LOCAL))).single().media)
    }

    @Test
    fun highRttCountsAndOneGoodSampleRestartsTimer() {
        var s = active()
        for (i in 1..5) {
            now += 1000
            s = step(s, CallEvent.Stats(call1, NetSample(now, 0, i * 100L, 900.0))).state
        }
        now += 1000
        s = step(s, CallEvent.Stats(call1, NetSample(now, 0, 600, 100.0))).state
        assertNull(s.weak.badSinceMs)
        for (i in 1..6) {
            now += 1000
            val t = step(s, CallEvent.Stats(call1, NetSample(now, 0, 600 + i * 100L, 900.0)))
            s = t.state
            assertTrue("第 $i 秒还不该降", t.effects.isEmpty())
        }
        now += 1000
        assertEquals(2, step(s, CallEvent.Stats(call1, NetSample(now, 0, 1300, 900.0))).effects.size)
    }

    @Test
    fun voiceCallNeverJudgesWeakNetwork() {
        var s = active(AssistSignalPayloadMedia.VOICE)
        repeat(10) {
            now += 1000
            val t = step(s, CallEvent.Stats(call1, NetSample(now, 0, 0, 2000.0)))
            s = t.state
            assertTrue(t.effects.isEmpty())
        }
    }

    @Test
    fun microphoneFailureEndsCameraFailureOnlyStopsSending() {
        val s = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData)).state
        val cam = step(s, CallEvent.MediaFailed(call1, MediaIssue.CAMERA_OPEN_FAILED))
        assertEquals(CallPhase.OFFERED, cam.state.phase)
        assertEquals(MediaPlan(sendAudio = true, sendVideo = false, recvVideo = true), cam.state.plan)
        assertEquals(listOf(CallEffect.Report(MediaIssue.CAMERA_OPEN_FAILED, call1)), cam.effects)

        val mic = step(s, CallEvent.MediaFailed(call1, MediaIssue.MICROPHONE_OPEN_FAILED))
        assertEquals(CallPhase.ENDED, mic.state.phase)
        assertEquals(CallEndReason.NO_MEDIA, mic.state.endReason)
        assertEquals(CallEffect.Report(MediaIssue.MICROPHONE_OPEN_FAILED, call1), mic.effects[0])
        assertEquals("no_media", (mic.effects[1] as CallEffect.Send).payload.data!!["reason"]!!.jsonPrimitive.content)
        assertEquals(CallEffect.Release(call1), mic.effects[2])
    }

    @Test
    fun peerFailureAndIceFailureEndCall() {
        val s = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData)).state
        val p = step(s, CallEvent.PeerFailed(call1))
        assertEquals(CallEndReason.FAILED, p.state.endReason)
        assertTrue(CallEffect.Release(call1) in p.effects)
        val i = step(active(), CallEvent.Ice(call1, IceState.FAILED))
        assertEquals(CallEndReason.NETWORK, i.state.endReason)
        assertEquals("network", sends(i).single().data!!["reason"]!!.jsonPrimitive.content)
    }

    @Test
    fun iceConnectedBeforeAnswerSentWaits() {
        val s = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData)).state
        assertEquals(CallPhase.OFFERED, step(s, CallEvent.Ice(call1, IceState.CONNECTED)).state.phase)
    }

    @Test
    fun timeouts() {
        val t = CallTimeouts()
        // 响铃没等到 offer → 空闲（ICE 留着）
        var s = step(CallState(), sig(AssistSignalKind.RING, ringId, data = ringData)).state
        now += t.ringMs - 1
        assertEquals(CallPhase.RINGING, step(s, CallEvent.Tick).state.phase)
        now += 1
        s = step(s, CallEvent.Tick).state
        assertEquals(CallPhase.IDLE, s.phase)
        assertEquals(1, s.iceServers.size)

        // 建 answer 太久 → 失败
        s = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData)).state
        now += t.answerMs
        val f = step(s, CallEvent.Tick)
        assertEquals(CallEndReason.FAILED, f.state.endReason)
        assertTrue(CallEffect.Release(call1) in f.effects)

        // 应答后一直连不上 → 网络
        s = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData)).state
        s = step(s, CallEvent.AnswerReady(call1, "a")).state
        now += t.connectMs
        assertEquals(CallEndReason.NETWORK, step(s, CallEvent.Tick).state.endReason)

        // 通话中断线：恢复则继续，断满 15 秒结束
        s = active()
        s = step(s, CallEvent.Ice(call1, IceState.DISCONNECTED)).state
        now += t.disconnectedMs - 1
        assertEquals(CallPhase.ACTIVE, step(s, CallEvent.Tick).state.phase)
        val back = step(s, CallEvent.Ice(call1, IceState.CONNECTED)).state
        assertNull(back.disconnectedSinceMs)
        now += 1
        val gone = step(s, CallEvent.Tick)
        assertEquals(CallEndReason.NETWORK, gone.state.endReason)

        // 结束页停留后回空闲，已结束的 callId 记着
        now += t.endedLingerMs
        val idle = step(gone.state, CallEvent.Tick).state
        assertEquals(CallPhase.IDLE, idle.phase)
        assertTrue(call1 in idle.endedCallIds)
        assertNull(idle.callId)
    }

    @Test
    fun endedCallIdsAreBounded() {
        var s = CallState()
        repeat(CallState.MAX_ENDED + 4) { i ->
            val id = "0190f0e0-0000-7000-8000-0000000001%02d".format(i)
            s = step(s, sig(AssistSignalKind.OFFER, id, data = offerData)).state
            s = step(s, CallEvent.Hangup(CallEndReason.LOCAL)).state
        }
        assertEquals(CallState.MAX_ENDED, s.endedCallIds.size)
    }

    @Test
    fun oversizedAnswerFailsInsteadOfSilentDrop() {
        val s = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData)).state
        val t = step(s, CallEvent.AnswerReady(call1, "a".repeat(CallData.MAX_PAYLOAD_BYTES)))
        assertEquals(CallEndReason.FAILED, t.state.endReason)
        assertEquals(AssistSignalKind.HANGUP, sends(t).single().kind)
    }

    @Test
    fun outgoingPayloadMatchesContractShape() {
        val s = step(CallState(), sig(AssistSignalKind.OFFER, call1, data = offerData)).state
        val out = sends(step(s, CallEvent.AnswerReady(call1, "v=0"))).single()
        val json = DeviceProtocol.payload(out)
        assertEquals(setOf("requestId", "callId", "kind", "media", "data"), json.keys)
        assertEquals("answer", json["kind"]!!.jsonPrimitive.content)
        assertEquals("video", json["media"]!!.jsonPrimitive.content)
    }

    @Test
    fun controllerSerializesAndPublishes() {
        val seen = mutableListOf<CallEffect>()
        val c = CallController({ now }, { local }) { seen += it }
        c.handle(sig(AssistSignalKind.OFFER, call1, data = offerData))
        assertEquals(CallPhase.OFFERED, c.state.value.phase)
        assertTrue(seen.single() is CallEffect.StartPeer)
        c.handle(CallEvent.Tick)
        assertEquals(1, seen.size)
    }
}
