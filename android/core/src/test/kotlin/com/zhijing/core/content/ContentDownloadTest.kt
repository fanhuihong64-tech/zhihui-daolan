package com.zhijing.core.content

import com.zhijing.core.activation.DeviceUpkeepTransport
import com.zhijing.core.gateway.GrantedToken
import com.zhijing.core.gateway.TokenProvider
import com.zhijing.core.generated.pkg.PackageDownload
import com.zhijing.core.generated.pkg.PackageSwitchWhen
import com.zhijing.core.generated.pkg.UpdateContentParams
import com.zhijing.core.generated.pkg.UpdateContentProgressVia
import com.zhijing.core.generated.protocol.DeviceContentDesiredRequest
import com.zhijing.core.generated.protocol.DeviceContentDesiredResponse
import com.zhijing.core.generated.protocol.DeviceContentState
import com.zhijing.core.generated.protocol.DeviceContentTrigger
import com.zhijing.core.generated.protocol.DeviceRotateRequest
import com.zhijing.core.generated.protocol.DeviceRotateResponse
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * 下载 / 刷新内容（feat/terminal-content 阶段 A）：对账 → 下载 → 逐文件校验 → 原子切换，
 * 进度模型（速度、剩余时间、当前文件）、退避重试、断点续传、切换失败保留旧内容。
 */
class ContentDownloadTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val server = MockWebServer()
    private val files = FileServer()
    private val http = OkHttpClient()
    private val v1 = TestPackages.version(1)
    private val v2 = TestPackages.version(2)

    /** 假时钟：每读一次走 50 ms，sleep 时按睡的时长前进 */
    private var clock = 0L
    private val now = { clock += 50; clock }
    private val sleeps = mutableListOf<Long>()

    @Before
    fun start() {
        server.dispatcher = files
        server.start()
        files.files["/v1.zip"] = v1.zip
        files.files["/v2.zip"] = v2.zip
    }

    @After
    fun stop() {
        server.close()
    }

    private fun url(path: String) = server.url(path).toString()

    private fun offer(path: String, bytes: ByteArray) = PackageDownload(url(path), bytes.size.toLong(), ContentFormat.sha256Hex(bytes))

    private fun params(target: TestPackages.Built, seq: Long, full: PackageDownload) =
        UpdateContentParams("r$seq", "o$seq", seq, target.contentHash, full, emptyList(), PackageSwitchWhen.IMMEDIATE, null)

    private class Rig(val store: PackageStore, val downloader: RangeDownloader, val updater: ContentUpdater, val monitor: ContentSyncMonitor)

    private fun rig(name: String): Rig {
        val store = PackageStore(File(tmp.root, "$name/content"), TestPackages.trust)
        val sleep: suspend (Long) -> Unit = { sleeps += it; clock += it }
        val downloader = RangeDownloader(http, File(tmp.root, "$name/download"), freeBytes = { Long.MAX_VALUE }, sleep = sleep, nowMs = now)
        val monitor = ContentSyncMonitor(now)
        return Rig(store, downloader, ContentUpdater(StoreSlots(store), downloader, sleep = sleep, monitor = monitor), monitor)
    }

    /** 期望版本按「当前哈希是不是目标」回答的对账接口 */
    private class DesiredApi(val target: TestPackages.Built, val seq: Long) : DeviceUpkeepTransport {
        val asked = mutableListOf<DeviceContentDesiredRequest>()
        override suspend fun rotate(request: DeviceRotateRequest): DeviceRotateResponse = error("不该调用")
        override suspend fun content(request: DeviceContentDesiredRequest): DeviceContentDesiredResponse {
            asked += request
            return if (request.contentHash == target.contentHash) {
                DeviceContentDesiredResponse(state = DeviceContentState.CURRENT, releaseSeq = seq, contentHash = target.contentHash)
            } else {
                DeviceContentDesiredResponse(state = DeviceContentState.UPDATE, releaseSeq = seq, contentHash = target.contentHash, commandId = "0196f0a0-0000-7000-8000-00000000c0d1")
            }
        }
    }

    private val tokens = object : TokenProvider {
        override suspend fun token(forceNew: Boolean) = GrantedToken("access-token-0123456789", Long.MAX_VALUE, null)
        override fun clear() = Unit
    }

    @Test
    fun `下载对账 要更新时下载切换 再对账为最新 进度页走完各阶段`() = runBlocking {
        val r = rig("reconcile")
        assertTrue(r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip))) {} is UpdateOutcome.Succeeded)
        val api = DesiredApi(v2, 2)
        val reconciler = ContentReconciler(api, tokens) { r.store.activeContentHash() }

        r.monitor.checking()
        val first = reconciler.reconcile(DeviceContentTrigger.COMMAND)
        r.monitor.reconciled(first.state, first.releaseSeq)
        assertEquals(DeviceContentState.UPDATE, first.state)
        assertEquals(ContentSyncPhase.CHECKING, r.monitor.current!!.phase) // 等后台推 updateContent
        assertEquals(RefreshResult.UPDATE_COMING, r.monitor.current!!.refresh)

        // 后台随后推来的 updateContent：下载 → 逐文件校验 → 切换
        files.cap = 4096
        val phases = mutableListOf<ContentSyncPhase>()
        val files0 = mutableListOf<String?>()
        val collected = mutableListOf<ContentSyncProgress>()
        r.monitor.listener = { collected += it }
        val out = r.updater.update(params(v2, 2, offer("/v2.zip", v2.zip))) {}
        r.monitor.listener = null
        assertTrue(out.toString(), out is UpdateOutcome.Succeeded)
        collected.forEach { phases += it.phase; files0 += it.currentFile }
        assertEquals(
            listOf(ContentSyncPhase.DOWNLOADING, ContentSyncPhase.VERIFYING, ContentSyncPhase.SWITCHING, ContentSyncPhase.SUCCEEDED),
            phases.distinct().filter { it != ContentSyncPhase.CHECKING },
        )
        // 当前文件：下载时是「完整包」，逐文件校验时是包内路径（含 pois.json）
        assertTrue(ContentSyncProgress.FILE_FULL in files0)
        assertTrue(files0.contains("pois.json"))
        // 总进度单调不减，最后为 1
        val fractions = collected.filter { it.phase != ContentSyncPhase.CHECKING }.map { it.fraction }
        assertTrue(fractions.toString(), fractions.zipWithNext().all { (a, b) -> b >= a })
        assertEquals(1f, fractions.last())
        // 下载中出现过速度与剩余时间
        assertTrue(collected.any { it.phase == ContentSyncPhase.DOWNLOADING && it.bytesPerSecond != null && it.remainingSeconds != null })
        // 校验进度：逐文件计数到总数
        val verify = collected.filter { it.phase == ContentSyncPhase.VERIFYING && it.filesTotal > 0 }
        assertTrue(verify.isNotEmpty())
        assertEquals(verify.last().filesTotal - 1, verify.last().filesChecked) // 最后一个文件校验完即转入切换

        r.monitor.checking()
        val second = reconciler.reconcile(DeviceContentTrigger.COMMAND)
        r.monitor.reconciled(second.state, second.releaseSeq)
        assertEquals(DeviceContentState.CURRENT, second.state)
        assertEquals(listOf(v1.contentHash, v2.contentHash), api.asked.map { it.contentHash })
        assertEquals(ContentSyncPhase.SUCCEEDED, r.monitor.current!!.phase)
        assertEquals(RefreshResult.UP_TO_DATE, r.monitor.current!!.refresh)
    }

    @Test
    fun `逐文件哈希不符 拒收 旧内容继续可用`() = runBlocking {
        val r = rig("filehash")
        r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip))) {}
        // 清单与签名都是 v2 的，但 pois.json 在签名之后被改过：整包哈希（按下发值）对得上，逐文件校验对不上
        val tampered = LinkedHashMap(v2.entries).apply {
            this["pois.json"] = this["pois.json"]!!.toString(Charsets.UTF_8).replace("GATE A2", "GATE A9").toByteArray()
        }
        val bad = TestPackages.zip(tampered)
        files.files["/bad.zip"] = bad
        val out = r.updater.update(params(v2, 2, offer("/bad.zip", bad))) {}
        assertEquals("HASH_MISMATCH", (out as UpdateOutcome.Failed).key)
        assertTrue(out.message, out.message.contains("pois.json"))
        assertEquals(v1.contentHash, r.store.activeContentHash())
        assertNotNull(r.store.active()) // 旧版本照常能读
        val last = r.monitor.current!!
        assertEquals(ContentSyncPhase.FAILED, last.phase)
        assertEquals("HASH_MISMATCH", last.errorKey)
    }

    @Test
    fun `断点续传 失败按指数退避重试 有进展清零`() = runBlocking {
        val r = rig("retry")
        val sha = ContentFormat.sha256Hex(v1.zip)
        File(tmp.root, "retry/download").mkdirs()
        r.downloader.partFile(sha).writeBytes(v1.zip.copyOfRange(0, 1500))
        files.cap = 4096
        files.failNext = 2
        val retries = mutableListOf<Pair<Int, Long>>()
        val file = r.downloader.fetch(url("/v1.zip"), v1.zip.size.toLong(), sha, null, {}, onRetry = { a, d, _ -> retries += a to d })
        assertEquals(sha, ContentFormat.sha256Hex(file))
        // 两次 503：等 1 s、2 s；之后每次都从已有字节续传
        assertEquals(listOf(1 to 1_000L, 2 to 2_000L), retries)
        assertEquals(listOf(1_000L, 2_000L), sleeps)
        assertEquals(listOf("bytes=1500-", "bytes=1500-", "bytes=1500-", "bytes=5596-"), files.requests.take(4).map { it.second })
    }

    @Test
    fun `连续没有进展超过上限 回 DOWNLOAD_FAILED 已下部分保留`() = runBlocking {
        val r = rig("giveup")
        val sha = ContentFormat.sha256Hex(v1.zip)
        File(tmp.root, "giveup/download").mkdirs()
        r.downloader.partFile(sha).writeBytes(v1.zip.copyOfRange(0, 800))
        files.failNext = 100
        val out = r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip))) {}
        assertEquals("DOWNLOAD_FAILED", (out as UpdateOutcome.Failed).key)
        assertEquals(listOf(1_000L, 2_000L, 4_000L), sleeps)
        assertEquals(800L, r.downloader.partFile(sha).length()) // 下次从 800 字节续传
        assertNull(r.store.active())
        assertEquals(ContentSyncPhase.FAILED, r.monitor.current!!.phase)
    }

    @Test
    fun `切换后自检失败 翻回旧槽 旧内容继续可用`() = runBlocking {
        val r = rig("selfcheck")
        r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip))) {}
        // spaces.json 引用一张不存在的底图：签名与逐文件哈希都对，切过去后读不出来
        val broken = TestPackages.version(3) { e ->
            val text = e["spaces.json"]!!.toString(Charsets.UTF_8)
            e["spaces.json"] = Regex("""blobs/[0-9a-f]{64}\.pmtiles""").replace(text, "blobs/${"0".repeat(64)}.pmtiles").toByteArray()
        }
        files.files["/v3.zip"] = broken.zip
        val out = r.updater.update(params(broken, 3, offer("/v3.zip", broken.zip))) {}
        assertEquals("SWITCH_FAILED", (out as UpdateOutcome.Failed).key)
        assertEquals(v1.contentHash, r.store.activeContentHash())
        assertEquals(v1.contentHash, r.store.active()!!.manifest.contentHash)
    }

    @Test
    fun `切换指针写不进 不动当前槽 旧内容继续可用 修好后可再更新`() = runBlocking {
        val r = rig("pointer")
        r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip))) {}
        // state.json.tmp 被占成非空目录：写临时指针文件失败
        val blocker = File(tmp.root, "pointer/content/state.json.tmp")
        File(blocker, "x").apply { parentFile!!.mkdirs(); writeText("x") }
        val out = r.updater.update(params(v2, 2, offer("/v2.zip", v2.zip))) {}
        assertEquals("SWITCH_FAILED", (out as UpdateOutcome.Failed).key)
        assertEquals(v1.contentHash, r.store.activeContentHash())
        assertNotNull(r.store.active())
        assertNull(r.store.previousContentHash())

        blocker.deleteRecursively()
        assertTrue(r.updater.update(params(v2, 2, offer("/v2.zip", v2.zip))) {} is UpdateOutcome.Succeeded)
        assertEquals(v2.contentHash, r.store.activeContentHash())
        assertEquals(v1.contentHash, r.store.previousContentHash())
    }

    @Test
    fun `刷新内容 对账失败报 reconcile_failed 已开始下载时对账结果不回退`() = runBlocking {
        val m = ContentSyncMonitor(now)
        val down = object : DeviceUpkeepTransport {
            override suspend fun rotate(request: DeviceRotateRequest): DeviceRotateResponse = error("不该调用")
            override suspend fun content(request: DeviceContentDesiredRequest): DeviceContentDesiredResponse = throw java.io.IOException("连不上")
        }
        val failed = runCatching { ContentReconciler(down, tokens) { null }.refresh(m) }
        assertTrue(failed.isFailure)
        assertEquals(ContentSyncPhase.FAILED, m.current!!.phase)
        assertEquals(ContentReconciler.RECONCILE_FAILED, m.current!!.errorKey)

        // 没有发布过内容
        val none = object : DeviceUpkeepTransport {
            override suspend fun rotate(request: DeviceRotateRequest): DeviceRotateResponse = error("不该调用")
            override suspend fun content(request: DeviceContentDesiredRequest) = DeviceContentDesiredResponse(state = DeviceContentState.NONE)
        }
        ContentReconciler(none, tokens) { null }.refresh(m)
        assertEquals(RefreshResult.NO_RELEASE, m.current!!.refresh)
        assertTrue(m.current!!.finished)

        // updateContent 比对账响应先到：已在下载，对账结论不覆盖下载进度
        m.checking()
        m.downloading(UpdateContentProgressVia.FULL, 2, 10, 100, force = true)
        m.reconciled(DeviceContentState.UPDATE, 2)
        assertEquals(ContentSyncPhase.DOWNLOADING, m.current!!.phase)
    }

    @Test
    fun `速度按滑动窗口 剩余时间向上取整`() {
        var t = 0L
        val m = SpeedMeter({ t }, windowMs = 5_000)
        m.sample(0)
        assertNull(m.bytesPerSecond())
        t = 1_000; m.sample(100_000)
        t = 2_000; m.sample(200_000)
        assertEquals(100_000L, m.bytesPerSecond())
        assertEquals(3L, m.remainingSeconds(200_000, 450_000))
        // 窗口外的老样本丢掉：之后变慢，速度跟着降
        t = 8_000; m.sample(230_000)
        t = 9_000; m.sample(240_000)
        assertEquals(10_000L, m.bytesPerSecond())
        // 字节回退（换包）从头计
        t = 9_500; m.sample(10)
        assertNull(m.bytesPerSecond())
    }

    @Test
    fun `退避有上限`() {
        val p = RetryPolicy(maxFailures = 8, baseDelayMs = 1_000, maxDelayMs = 30_000)
        assertEquals(listOf(0L, 1_000L, 2_000L, 4_000L, 8_000L, 16_000L, 30_000L, 30_000L), (0..7).map { p.delayFor(it) })
    }

    @Test
    fun `总进度按阶段单调`() {
        val dl = ContentSyncProgress(ContentSyncPhase.DOWNLOADING, UpdateContentProgressVia.FULL, bytes = 50, total = 100)
        val idle = ContentSyncProgress(ContentSyncPhase.WAITING_IDLE, total = 100, bytes = 100)
        val vf = ContentSyncProgress(ContentSyncPhase.VERIFYING, filesChecked = 3, filesTotal = 6)
        val sw = ContentSyncProgress(ContentSyncPhase.SWITCHING)
        assertEquals(0.4f, dl.fraction, 1e-6f)
        assertEquals(0.8f, idle.fraction, 1e-6f)
        assertEquals(0.875f, vf.fraction, 1e-6f)
        assertTrue(sw.fraction > vf.fraction && sw.fraction < 1f)
        assertFalse(sw.finished)
    }
}
