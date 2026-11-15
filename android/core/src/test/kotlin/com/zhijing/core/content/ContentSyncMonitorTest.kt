package com.zhijing.core.content

import com.zhijing.core.generated.pkg.UpdateContentProgressVia
import com.zhijing.core.generated.protocol.DeviceContentState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 进度页依赖的状态机：对账结论、下载节流、重试与失败、阶段推进。
 * 用假时钟，结果确定。
 */
class ContentSyncMonitorTest {
    private var now = 0L
    private val monitor = ContentSyncMonitor { now }
    private val emitted = mutableListOf<ContentSyncProgress>()

    init {
        monitor.listener = { emitted += it }
    }

    private fun dl(bytes: Long, total: Long = 1000, force: Boolean = false, via: UpdateContentProgressVia = UpdateContentProgressVia.FULL) =
        monitor.downloading(via, releaseSeq = 3, bytes = bytes, total = total, force = force)

    @Test
    fun `对账结论 已是最新与没有发布都结束`() {
        monitor.checking()
        monitor.reconciled(DeviceContentState.CURRENT, 7)
        val current = monitor.current!!
        assertEquals(ContentSyncPhase.SUCCEEDED, current.phase)
        assertEquals(RefreshResult.UP_TO_DATE, current.refresh)
        assertEquals(7L, current.releaseSeq)
        assertTrue(current.finished)

        monitor.checking()
        monitor.reconciled(DeviceContentState.NONE, null)
        assertEquals(RefreshResult.NO_RELEASE, monitor.current!!.refresh)
        assertEquals(ContentSyncPhase.SUCCEEDED, monitor.current!!.phase)
    }

    @Test
    fun `要更新与排队停在检查 等指令推过来`() {
        monitor.checking()
        monitor.reconciled(DeviceContentState.UPDATE, 8)
        assertEquals(ContentSyncPhase.CHECKING, monitor.current!!.phase)
        assertEquals(RefreshResult.UPDATE_COMING, monitor.current!!.refresh)
        assertEquals(8L, monitor.current!!.releaseSeq)
        assertFalse(monitor.current!!.finished)

        monitor.checking()
        monitor.reconciled(DeviceContentState.WAITING, 9)
        assertEquals(RefreshResult.QUEUED, monitor.current!!.refresh)
        assertEquals(9L, monitor.current!!.releaseSeq)
        assertEquals(ContentSyncPhase.CHECKING, monitor.current!!.phase)
    }

    @Test
    fun `已经开始下载时对账结果不回退`() {
        monitor.checking()
        dl(0, force = true)
        assertEquals(ContentSyncPhase.DOWNLOADING, monitor.current!!.phase)
        monitor.reconciled(DeviceContentState.UPDATE, 9)
        assertEquals(ContentSyncPhase.DOWNLOADING, monitor.current!!.phase)
        assertNull(monitor.current!!.refresh)
        assertEquals(3L, monitor.current!!.releaseSeq)
    }

    @Test
    fun `下载每 250 毫秒最多刷新一次 开始与结束强制`() {
        now = 1000
        dl(0, force = true)
        assertEquals(1, emitted.size)
        now = 1100
        dl(100)
        assertEquals(1, emitted.size)
        now = 1249
        dl(200)
        assertEquals(1, emitted.size)
        now = 1250
        dl(300)
        assertEquals(2, emitted.size)
        assertEquals(300L, monitor.current!!.bytes)
        // 下载完成（bytes == total）不等节流
        now = 1300
        dl(1000)
        assertEquals(3, emitted.size)
        assertEquals(1000L, monitor.current!!.bytes)
    }

    @Test
    fun `重试清空速度与剩余时间 保留已下字节`() {
        now = 0
        dl(0, force = true)
        now = 1000
        dl(1000, total = 5000)
        assertEquals(1000L, monitor.current!!.bytesPerSecond)
        assertEquals(4L, monitor.current!!.remainingSeconds)

        monitor.retrying(attempt = 2, delayMs = 4_000, reason = "timeout")
        val retry = monitor.current!!
        assertEquals(ContentSyncPhase.RETRYING, retry.phase)
        assertEquals(2, retry.attempt)
        assertEquals(4_000L, retry.retryInMs)
        assertEquals("timeout", retry.message)
        assertEquals(1000L, retry.bytes)
        assertNull(retry.bytesPerSecond)
        assertNull(retry.remainingSeconds)
        assertEquals(0.16f, retry.fraction, 1e-5f)

        monitor.failed("network", "连不上")
        val failed = monitor.current!!
        assertEquals(ContentSyncPhase.FAILED, failed.phase)
        assertEquals("network", failed.errorKey)
        assertNull(failed.retryInMs)
        assertEquals(0f, failed.fraction, 1e-6f)
        assertTrue(failed.finished)
    }

    @Test
    fun `校验 等空闲 切换 完成各阶段的进度`() {
        monitor.downloading(UpdateContentProgressVia.DELTA, 3, 500, 500, force = true)
        assertEquals(ContentSyncProgress.FILE_DELTA, monitor.current!!.currentFile)

        monitor.verifying(UpdateContentProgressVia.DELTA, 3, total = 500, checked = 1, filesTotal = 4, path = "pois.json")
        assertEquals(ContentSyncPhase.VERIFYING, monitor.current!!.phase)
        assertEquals("pois.json", monitor.current!!.currentFile)
        assertEquals(0.8f + 0.15f * 0.25f, monitor.current!!.fraction, 1e-5f)
        assertEquals(500L, monitor.current!!.bytes)

        // 没给具体文件时显示包类型
        monitor.verifying(UpdateContentProgressVia.FULL, 3, total = 500, checked = 0, filesTotal = 0, path = null)
        assertEquals(ContentSyncProgress.FILE_FULL, monitor.current!!.currentFile)
        assertEquals(0.8f, monitor.current!!.fraction, 1e-6f)

        monitor.waitingIdle(UpdateContentProgressVia.DELTA, 3, 500)
        assertEquals(ContentSyncPhase.WAITING_IDLE, monitor.current!!.phase)
        assertEquals(0.8f, monitor.current!!.fraction, 1e-6f)
        assertFalse(monitor.current!!.finished)

        monitor.switching(UpdateContentProgressVia.DELTA, 3, 500)
        assertEquals(ContentSyncPhase.SWITCHING, monitor.current!!.phase)
        assertEquals(0.975f, monitor.current!!.fraction, 1e-5f)

        monitor.succeeded(4)
        assertEquals(ContentSyncPhase.SUCCEEDED, monitor.current!!.phase)
        assertEquals(4L, monitor.current!!.releaseSeq)
        assertEquals(1f, monitor.current!!.fraction, 1e-6f)
        assertEquals(UpdateContentProgressVia.DELTA, monitor.current!!.via)
        assertEquals(500L, monitor.current!!.total)
        assertTrue(monitor.current!!.finished)

        monitor.clear()
        assertNull(monitor.current)
        assertNull(monitor.state.value)
    }

    @Test
    fun `速度样本不足不出数 字节变少从头计`() {
        var t = 0L
        val meter = SpeedMeter({ t }, windowMs = 5_000, minSpanMs = 500)
        meter.sample(1_000)
        assertNull(meter.bytesPerSecond())
        t = 300
        meter.sample(2_000)
        assertNull(meter.bytesPerSecond())

        t = 600
        meter.sample(3_000)
        assertEquals(3_333L, meter.bytesPerSecond())

        // 换包或续传位置回退：旧样本清掉
        meter.sample(10)
        assertNull(meter.bytesPerSecond())
        t = 1_200
        meter.sample(20)
        assertEquals(16L, meter.bytesPerSecond())
        assertEquals(62L, meter.remainingSeconds(20, 1_000)!!)
    }
}
