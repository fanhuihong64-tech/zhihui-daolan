package com.zhijing.core.notice

import com.zhijing.core.content.ContentSyncPhase
import com.zhijing.core.content.ContentSyncProgress
import com.zhijing.core.generated.pkg.PackageDownload
import com.zhijing.core.generated.pkg.PackageSwitchWhen
import com.zhijing.core.generated.pkg.UpdateContentNotice
import com.zhijing.core.generated.pkg.UpdateContentNoticeKind as ContentNoticeKind
import com.zhijing.core.generated.pkg.UpdateContentParams
import com.zhijing.core.generated.protocol.RolloutNoticePayload
import com.zhijing.core.generated.protocol.UpdateContentNoticeKind as GatewayNoticeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 提示条状态机：下载中 / 就绪 / 完成 / quiet / 缺失 notice / 设置类指令（B3-5）。 */
class RolloutNoticeCenterTest {
    private var now = 1_000L
    private val reported = mutableListOf<String>()
    private val center = RolloutNoticeCenter(nowMs = { now }).also { it.onShown = { id -> reported += id } }

    private val params = UpdateContentParams(
        releaseId = "rel",
        rolloutId = "roll-1",
        releaseSeq = 3,
        contentHash = "hash",
        full = PackageDownload("https://example.com/full.zip", 10_000, "sha"),
        deltas = emptyList(),
        switchWhen = PackageSwitchWhen.IDLE,
    )

    private fun notice(
        kind: ContentNoticeKind = ContentNoticeKind.CONTENT,
        label: String = "ZJ1.3",
        quiet: Boolean = false,
    ) = UpdateContentNotice(kind, label, 10_000, "有新内容正在更新", quiet)

    private fun payload(
        kind: GatewayNoticeKind = GatewayNoticeKind.CONTENT,
        label: String = "ZJ1.3",
        quiet: Boolean = false,
        rolloutId: String = "roll-1",
    ) = RolloutNoticePayload(
        rolloutId = rolloutId,
        releaseSeq = 3,
        versionLabel = label,
        kind = kind,
        estimatedBytes = 10_000,
        batch = 0,
        expectedStartAt = null,
        title = "有新内容正在更新",
        quiet = quiet,
    )

    private fun progress(phase: ContentSyncPhase, bytes: Long = 0, total: Long = 0, errorKey: String? = null) =
        ContentSyncProgress(phase = phase, bytes = bytes, total = total, errorKey = errorKey)

    @Test
    fun downloadingShowsPercentAndReportsShown() {
        center.onRolloutNotice(payload())
        assertEquals(RolloutNoticeView.Downloading("ZJ1.3", false, null), center.guest.value)
        center.onProgress(progress(ContentSyncPhase.DOWNLOADING, bytes = 4_200, total = 10_000))
        assertEquals(RolloutNoticeView.Downloading("ZJ1.3", false, 42), center.guest.value)
        assertEquals(listOf("roll-1"), reported)
    }

    @Test
    fun waitingIdleBecomesReady() {
        center.onUpdateContent(params.copy(notice = notice()))
        center.onProgress(progress(ContentSyncPhase.DOWNLOADING, bytes = 10_000, total = 10_000))
        center.onProgress(progress(ContentSyncPhase.WAITING_IDLE))
        assertEquals(RolloutNoticeView.Ready("ZJ1.3", false), center.guest.value)
    }

    @Test
    fun switchingThenSucceededShowsDoneAndExpiresAfterThreeSeconds() {
        center.onUpdateContent(params.copy(notice = notice()))
        center.onProgress(progress(ContentSyncPhase.SWITCHING))
        assertEquals(RolloutNoticeView.Downloading("ZJ1.3", false, 100), center.guest.value)
        center.onProgress(progress(ContentSyncPhase.SUCCEEDED))
        assertEquals(RolloutNoticeView.Done("ZJ1.3", false), center.guest.value)
        now += RolloutNoticeCenter.DONE_HOLD_MS - 1
        center.tick()
        assertEquals(RolloutNoticeView.Done("ZJ1.3", false), center.guest.value)
        now += 1
        center.tick()
        assertNull(center.guest.value)
        // 维护页留着最后一次结果，装机人员回来能看到
        assertEquals(RolloutNoticeView.Done("ZJ1.3", false), center.maintenance.value)
    }

    @Test
    fun quietNoticeOnlyShowsOnMaintenancePage() {
        center.onRolloutNotice(payload(kind = GatewayNoticeKind.DEVICE_LAYER, quiet = true))
        assertNull(center.guest.value)
        assertEquals(RolloutNoticeView.Downloading("ZJ1.3", true, null), center.maintenance.value)
        center.onProgress(progress(ContentSyncPhase.DOWNLOADING, bytes = 500, total = 1_000))
        assertNull(center.guest.value)
        assertEquals(RolloutNoticeView.Downloading("ZJ1.3", true, 50), center.maintenance.value)
    }

    @Test
    fun missingNoticeFallsBackToContentAndLoud() {
        center.onUpdateContent(params)
        assertEquals(RolloutNoticeView.Downloading("ZJ1.3", false, null), center.guest.value)
    }

    @Test
    fun settingsKindNeverShows() {
        center.onRolloutNotice(payload(kind = GatewayNoticeKind.SETTINGS))
        assertNull(center.guest.value)
        assertNull(center.maintenance.value)
        center.onUpdateContent(params.copy(notice = notice(kind = ContentNoticeKind.SETTINGS)))
        assertNull(center.guest.value)
        assertNull(center.maintenance.value)
    }

    @Test
    fun updateContentKeepsRolloutIdFromNoticeAndKeepsProgress() {
        center.onRolloutNotice(payload())
        center.onProgress(progress(ContentSyncPhase.DOWNLOADING, bytes = 3_000, total = 10_000))
        center.onUpdateContent(params.copy(notice = notice(quiet = false)))
        // 同一次下发：进度不清零，回执不重复
        assertEquals(RolloutNoticeView.Downloading("ZJ1.3", false, 30), center.guest.value)
        assertEquals(listOf("roll-1"), reported)
    }

    @Test
    fun repeatedNoticeIsIdempotentButNewRolloutReportsAgain() {
        center.onRolloutNotice(payload())
        center.onRolloutNotice(payload())
        assertEquals(listOf("roll-1"), reported)
        center.onRolloutNotice(payload(rolloutId = "roll-2", label = "ZJ1.4"))
        assertEquals(listOf("roll-1", "roll-2"), reported)
        assertEquals("ZJ1.4", center.guest.value?.versionLabel)
    }

    @Test
    fun failureShowsGuestRetryAndExplainsOnMaintenancePage() {
        center.onUpdateContent(params.copy(notice = notice()))
        center.onProgress(progress(ContentSyncPhase.DOWNLOADING, bytes = 1_000, total = 10_000))
        center.onProgress(progress(ContentSyncPhase.FAILED, errorKey = "DOWNLOAD_FAILED"))
        // t3h：失败不再静悄悄消失，游客条显示「更新没有完成…正在自动重试」
        assertTrue(center.guest.value is RolloutNoticeView.Failed)
        val m = center.maintenance.value
        assertTrue(m is RolloutNoticeView.Failed)
        assertEquals("DOWNLOAD_FAILED", (m as RolloutNoticeView.Failed).errorKey)
    }

    @Test
    fun progressWithoutNoticeDoesNotPopBar() {
        center.onProgress(progress(ContentSyncPhase.DOWNLOADING, bytes = 1, total = 2))
        assertNull(center.guest.value)
        assertNull(center.maintenance.value)
    }
}
