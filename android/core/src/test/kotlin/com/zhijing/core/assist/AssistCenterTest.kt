package com.zhijing.core.assist

import com.zhijing.core.generated.protocol.AssistAckPayload
import com.zhijing.core.generated.protocol.AssistHandling
import com.zhijing.core.generated.protocol.AssistRaisePayload
import com.zhijing.core.generated.protocol.AssistReason
import com.zhijing.core.generated.protocol.AssistReplyPayload
import com.zhijing.core.generated.protocol.AssistStatus
import com.zhijing.core.generated.protocol.AssistTier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

class AssistCenterTest {
    private var now = 1_762_650_000_000L
    private var seq = 0
    private val sent = mutableListOf<AssistRaisePayload>()
    private var linkUp = true
    private val caps = CapabilityDetector.detect(
        CapabilityObservation(inputs = listOf(AudioPort.USB_MIC), outputs = listOf(AudioPort.HDMI_OUT)),
        now,
    )

    private fun center(store: AssistQueueStore = MemoryAssistQueueStore()) = AssistCenter(
        store = store,
        capabilities = { caps },
        clock = { now },
        newLocalId = { "local-${++seq}-abcdef" },
    ).also { c ->
        c.link = AssistLink { p -> if (linkUp) sent.add(p) else false }
    }

    private fun ack(localId: String, status: AssistStatus = AssistStatus.PENDING, merged: Boolean = false) =
        AssistAckPayload(localId, "0190f0e0-0000-7000-8000-000000000001", status, null, merged, "2025-11-09T01:00:01Z")

    @Test
    fun onlineRaiseIsSentOnceWithCapabilityTier() {
        val c = center()
        c.setOnline(true)
        val r = c.raise(AssistReason.UNWELL, "en")
        assertTrue(r is RaiseResult.Sent)
        assertEquals(1, sent.size)
        val p = sent.single()
        assertEquals(AssistTier.VOICE, p.tier)
        assertFalse(p.queued)
        assertEquals("en", p.lang)
        assertEquals(caps, p.capabilities)
        assertEquals(AssistPhase.SENT, c.view.value!!.phase)
        assertEquals(1, c.pendingCount())
    }

    @Test
    fun repeatWithinSixtySecondsCountsOnce() {
        val c = center()
        c.setOnline(true)
        val first = c.raise(AssistReason.LOST, "zh-Hans")
        now += 59_999
        val again = c.raise(AssistReason.OTHER, "zh-Hans")
        assertTrue(again is RaiseResult.Duplicate)
        assertEquals(first.view.localId, again.view.localId)
        assertEquals(1, sent.size)
        // 关掉求助页后 60 秒内再按：仍算同一次，并把求助页重新打开
        c.dismiss()
        assertNull(c.view.value)
        val third = c.raise(AssistReason.OTHER, "zh-Hans")
        assertTrue(third is RaiseResult.Duplicate)
        assertEquals(first.view.localId, c.view.value!!.localId)
        now += 1
        val later = c.raise(AssistReason.OTHER, "zh-Hans")
        assertTrue(later is RaiseResult.Sent)
        assertEquals(2, sent.size)
    }

    @Test
    fun offlineQueuesThenFlushesWhenOnline() {
        val c = center()
        c.setOnline(false)
        val r = c.raise(AssistReason.DIRECTIONS, "ja")
        assertTrue(r is RaiseResult.Queued)
        assertEquals(AssistTier.ALARM, r.view.tier)
        assertEquals(AssistPhase.QUEUED, r.view.phase)
        assertTrue(sent.isEmpty())
        c.setOnline(true)
        assertEquals(1, sent.size)
        assertTrue(sent.single().queued)
        assertEquals(r.view.localId, sent.single().localId)
        assertEquals(AssistPhase.SENT, c.view.value!!.phase)
        assertEquals(AssistTier.VOICE, c.view.value!!.tier)
        // 没回执就再断再连：同一个 localId 再补发一次（后台按 localId 去重）
        c.setOnline(false)
        c.setOnline(true)
        assertEquals(2, sent.size)
        assertEquals(sent[0].localId, sent[1].localId)
        c.onAck(ack(r.view.localId))
        assertEquals(0, c.pendingCount())
        assertEquals(AssistPhase.ACKED, c.view.value!!.phase)
        c.setOnline(false)
        c.setOnline(true)
        assertEquals(2, sent.size)
    }

    @Test
    fun onlineButSendFailsIsQueued() {
        val c = center()
        c.setOnline(true)
        linkUp = false
        val r = c.raise(AssistReason.OTHER, null)
        assertTrue(r is RaiseResult.Queued)
        assertEquals(1, c.pendingCount())
        linkUp = true
        assertEquals(1, c.flush())
        assertTrue(sent.single().queued)
    }

    @Test
    fun queueSurvivesRestart() {
        val dir = Files.createTempDirectory("assist").toFile()
        val file = dir.resolve("assist-queue.json")
        val a = center(FileAssistQueueStore(file))
        a.setOnline(false)
        val r = a.raise(AssistReason.UNWELL, "ko")
        assertTrue(file.isFile)
        val b = center(FileAssistQueueStore(file))
        assertEquals(1, b.pendingCount())
        assertEquals(r.view.localId, b.pending().single().localId)
        assertEquals(AssistReason.UNWELL, b.pending().single().reason)
        b.setOnline(true)
        assertEquals(r.view.localId, sent.single().localId)
        b.onAck(ack(r.view.localId))
        assertEquals(0, center(FileAssistQueueStore(file)).pendingCount())
        // 坏文件按空处理
        file.writeText("{not json")
        assertEquals(0, center(FileAssistQueueStore(file)).pendingCount())
        dir.deleteRecursively()
    }

    @Test
    fun ackAndRepliesUpdateTheScreen() {
        val c = center()
        c.setOnline(true)
        val id = c.raise(AssistReason.LOST, "en").view.localId
        c.onAck(ack(id, AssistStatus.HANDLING, merged = true).copy(handling = AssistHandling.TEXT))
        val v = c.view.value!!
        assertEquals(AssistStatus.HANDLING, v.status)
        assertEquals(AssistHandling.TEXT, v.handling)
        assertTrue(v.merged)
        val reply = AssistReplyPayload(v.requestId!!, id, "0190f0e0-0000-7000-8000-0000000000aa", "测试文本：请在原地稍候", "2025-11-09T01:01:00Z")
        c.onReply(reply)
        c.onReply(reply)
        assertEquals(1, c.view.value!!.replies.size)
        // 别人的回复不显示
        c.onReply(reply.copy(localId = "other-local-id", requestId = "0190f0e0-0000-7000-8000-0000000000ff", replyId = "x"))
        assertEquals(1, c.view.value!!.replies.size)
        c.onAck(ack(id, AssistStatus.RESOLVED))
        assertTrue(c.view.value!!.closed)
        // 关掉以后到的回复也记上，60 秒内再按时能看到
        c.dismiss()
        c.onReply(reply.copy(replyId = "0190f0e0-0000-7000-8000-0000000000ab"))
        assertEquals(2, c.latest()!!.replies.size)
    }

    @Test
    fun onAcceptedFiresOncePerAcceptedRaiseNotForDuplicates() {
        // 数据统计接线口径：受理才记 assist.requested，60 秒内重复按压不重记
        val c = center()
        val accepted = mutableListOf<PendingRaise>()
        c.onAccepted = { accepted.add(it) }
        c.setOnline(true)
        c.raise(AssistReason.UNWELL, "zh-Hans")
        assertEquals(1, accepted.size)
        now += 30_000
        val dup = c.raise(AssistReason.LOST, "zh-Hans")
        assertTrue(dup is RaiseResult.Duplicate)
        assertEquals(1, accepted.size)
        // 关掉求助页再按（仍在去重窗内）也不重记
        c.dismiss()
        c.raise(AssistReason.OTHER, "zh-Hans")
        assertEquals(1, accepted.size)
        // 窗口过后重新受理，再记一次
        now += 31_000
        c.raise(AssistReason.OTHER, "zh-Hans")
        assertEquals(2, accepted.size)
        assertEquals(2, accepted.map { it.localId }.distinct().size)
    }

    @Test
    fun onAcceptedFiresForQueuedRaiseAndNotAgainOnFlush() {
        // 断网排队也算一次受理；联网补发不能重复触发（统计只记一次）
        val c = center()
        val accepted = mutableListOf<PendingRaise>()
        c.onAccepted = { accepted.add(it) }
        linkUp = false
        val r = c.raise(AssistReason.DIRECTIONS, "en")
        assertTrue(r is RaiseResult.Queued)
        assertEquals(1, accepted.size)
        linkUp = true
        c.setOnline(true)
        assertEquals(1, sent.size)
        assertEquals(1, accepted.size)
    }

    @Test
    fun randomLocalIdMatchesContract() {
        repeat(20) {
            val id = AssistCenter.randomLocalId()
            assertTrue(id, Regex("^[A-Za-z0-9_-]{8,64}$").matches(id))
        }
    }
}
