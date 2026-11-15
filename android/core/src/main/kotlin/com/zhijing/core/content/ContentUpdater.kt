package com.zhijing.core.content

import com.zhijing.core.activation.await
import com.zhijing.core.generated.pkg.PackageSwitchWhen
import com.zhijing.core.generated.pkg.PackageSyncStage
import com.zhijing.core.generated.pkg.UpdateContentParams
import com.zhijing.core.generated.pkg.UpdateContentProgress
import com.zhijing.core.generated.pkg.UpdateContentProgressVia
import com.zhijing.core.generated.pkg.UpdateContentResult
import com.zhijing.core.generated.pkg.UpdateContentResultVia
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.atomic.AtomicLong

/** 同步失败：[key] 是稳定的错误键（回执 error.code，后台按 SYNC_ERROR_TEXT 渲染原因与下一步）。 */
class SyncFailure(val key: String, message: String) : Exception(message)

/**
 * HTTP Range 断点续传下载器（docs/历史/M3-实施计划.md §3.1）。
 *
 * - 下载到 `<dir>/<sha256>.part`，文件本身就是进度：断网、进程被杀、整机重启后，同一个包（按 SHA-256 认）从已有字节续传；
 * - 每次请求 `Range: bytes=<已有>-`，服务器回 200（不认 Range）时从头写；失败按 [RetryPolicy] 指数退避重试（1 s、2 s、4 s…，
 *   单次等待不超过 30 s），连续 3 次没有任何进展才算失败（`DOWNLOAD_FAILED`），有进展就清零；
 * - 开始前查存储空间：剩余要下的字节 + 整包大小（解包落盘）都放得下才下（`DISK_FULL`）；
 * - 可限速（字节/秒）；进度每 5% 或 2 秒最多报一次；
 * - 下完比对整个文件的 SHA-256（`HASH_MISMATCH`，坏文件删掉，下次从头）。
 * 下载地址是限时签名链接，不进日志、不落盘。
 */
class RangeDownloader(
    private val http: OkHttpClient,
    private val dir: File,
    private val freeBytes: () -> Long,
    private val sleep: suspend (Long) -> Unit = { delay(it) },
    private val nowMs: () -> Long = { System.currentTimeMillis() },
    private val retry: RetryPolicy = RetryPolicy(),
) {
    fun partFile(sha256: String) = File(dir, "$sha256.part")
    private fun doneFile(sha256: String) = File(dir, "$sha256.zip")

    /**
     * 下载并校验，返回完整文件。[onProgress] 收到已有字节数（回执用，每 5% / 2 秒最多一次）；
     * [onBytes] 每读到一块就报已有字节数（进度页算速度用）；[onRetry] 在每次退避等待前报（连续失败次数、等待毫秒、原因）；
     * [cancelled] 为 true 时尽快停（已下的保留）。
     */
    suspend fun fetch(
        url: String,
        size: Long,
        sha256: String,
        maxBytesPerSecond: Long?,
        onProgress: (Long) -> Unit,
        cancelled: () -> Boolean = { false },
        onBytes: (Long) -> Unit = {},
        onRetry: (attempt: Int, delayMs: Long, reason: String) -> Unit = { _, _, _ -> },
    ): File = withContext(Dispatchers.IO) {
        dir.mkdirs()
        val done = doneFile(sha256)
        if (done.isFile && done.length() == size && ContentFormat.sha256Hex(done) == sha256) {
            onProgress(size)
            onBytes(size)
            return@withContext done
        }
        done.delete()
        val part = partFile(sha256)
        if (part.length() > size) part.delete()
        var have = part.length()
        val need = (size - have) + size
        if (freeBytes() < need) throw SyncFailure("DISK_FULL", "存储空间不足：需要约 ${need / MB + 1} MB，可用 ${freeBytes() / MB} MB")

        val progress = Throttle(size, nowMs, onProgress)
        progress.report(have, force = true)
        onBytes(have)
        val limiter = maxBytesPerSecond?.takeIf { it > 0 }?.let { RateLimiter(it, nowMs, sleep) }
        var failures = 0
        while (have < size) {
            if (cancelled()) throw SyncFailure(SUPERSEDED, "有新的下发要求，本次下载已停止（已下部分保留）")
            val before = have
            try {
                have = requestOnce(url, part, have, size, limiter, progress, cancelled, onBytes)
            } catch (e: CancellationException) {
                throw e
            } catch (e: SyncFailure) {
                throw e
            } catch (e: IOException) {
                have = part.length()
                if (have > before) failures = 0
                failures++
                val reason = e.message ?: e.javaClass.simpleName
                if (failures > retry.maxFailures) throw SyncFailure("DOWNLOAD_FAILED", "下载失败：$reason（已重试 ${retry.maxFailures} 次）")
                val wait = retry.delayFor(failures)
                onRetry(failures, wait, reason)
                sleep(wait)
                continue
            }
            if (have > before) failures = 0
        }
        if (part.length() != size || ContentFormat.sha256Hex(part) != sha256) {
            part.delete()
            throw SyncFailure("HASH_MISMATCH", "下载的文件 SHA-256 与下发要求不一致")
        }
        if (!part.renameTo(done)) {
            part.copyTo(done, overwrite = true)
            part.delete()
        }
        done
    }

    /** 一次 Range 请求，把收到的字节追加进 part；返回之后的已有字节数。服务端回错时抛 IOException（计入重试）。 */
    private suspend fun requestOnce(
        url: String,
        part: File,
        have: Long,
        size: Long,
        limiter: RateLimiter?,
        progress: Throttle,
        cancelled: () -> Boolean,
        onBytes: (Long) -> Unit,
    ): Long {
        val request = Request.Builder().url(url).header("Range", "bytes=$have-").build()
        http.newCall(request).await().use { res ->
            val append = when (res.code) {
                206 -> {
                    val start = res.header("Content-Range")?.let { CONTENT_RANGE.find(it)?.groupValues?.get(1)?.toLongOrNull() }
                    if (start != null && start != have) throw IOException("续传位置不对（HTTP 206 from $start）")
                    true
                }
                200 -> false // 服务器不认 Range：从头写
                416 -> {
                    // 本地已有的比服务器的多（文件换了）：丢掉重下
                    part.delete()
                    throw IOException("HTTP 416")
                }
                else -> throw IOException("HTTP ${res.code}")
            }
            var at = if (append) have else 0L
            val body = res.body
            FileOutputStream(part, append).use { out ->
                val source = body.byteStream()
                val buf = ByteArray(BUFFER)
                while (at < size) {
                    if (cancelled()) break
                    val max = minOf(buf.size.toLong(), size - at).toInt()
                    val n = source.read(buf, 0, max)
                    if (n < 0) break
                    out.write(buf, 0, n)
                    at += n
                    progress.report(at)
                    onBytes(at)
                    limiter?.consume(n.toLong())
                }
                out.flush()
                out.fd.sync()
            }
            return at
        }
    }

    /** 清理下载区：保留 [keep] 与最近的 [spare] 个其他文件（期望状态来回切换时按哈希复用），其余删掉 */
    fun prune(keep: Set<String>, spare: Int = 2) {
        val files = dir.listFiles()?.filter { it.isFile } ?: return
        val others = files.filter { it.name.substringBefore('.') !in keep }.sortedByDescending { it.lastModified() }
        others.drop(spare).forEach { it.delete() }
    }

    private class Throttle(private val total: Long, private val nowMs: () -> Long, private val emit: (Long) -> Unit) {
        private var lastPct = -100L
        private var lastAt = 0L
        fun report(bytes: Long, force: Boolean = false) {
            val pct = if (total > 0) bytes * 100 / total else 100
            val now = nowMs()
            if (force || pct >= lastPct + 5 || now - lastAt >= 2_000 || bytes >= total) {
                if (!force && bytes >= total && lastPct >= 100) return
                lastPct = pct
                lastAt = now
                emit(bytes)
            }
        }
    }

    /** 简单限速：按开始以来的平均速度，超了就睡到该有的时间 */
    private class RateLimiter(private val bps: Long, private val nowMs: () -> Long, private val sleep: suspend (Long) -> Unit) {
        private val startedAt = nowMs()
        private var bytes = 0L
        private var slept = 0L
        suspend fun consume(n: Long) {
            bytes += n
            val due = bytes * 1000 / bps
            val elapsed = nowMs() - startedAt + slept
            if (due > elapsed) {
                val wait = due - elapsed
                slept += wait
                sleep(wait)
            }
        }
    }

    companion object {
        /** 连续没有进展的失败上限（同 [RetryPolicy.maxFailures] 默认值） */
        const val MAX_FAILURES = 3
        const val SUPERSEDED = "SUPERSEDED"
        private const val BUFFER = 64 * 1024
        private const val MB = 1024L * 1024L
        private val CONTENT_RANGE = Regex("""bytes\s+(\d+)-""")
    }
}

/** 双槽的读写入口（:app 用 ContentSync 实现：带锁、切换后热重载主界面；测试直接用 PackageStore）。 */
interface ContentSlots {
    fun activeContentHash(): String?
    fun previousContentHash(): String?
    fun precheck(file: File, delta: Boolean, expectedContentHash: String): ImportResult.Failed?
    suspend fun install(file: File, delta: Boolean): ImportResult

    /** 同 [install]，并报逐文件校验进度（进度页「当前文件」）；不支持的实现退回不带进度的版本 */
    suspend fun install(file: File, delta: Boolean, onFile: FileCheckListener): ImportResult = install(file, delta)

    /** 切回上一槽；没有可切回的返回 null */
    suspend fun switchBack(): LoadedPackage?

    /** 内容包 v1.1 设备层：记下下发指定的设备位（变了时界面换「您在这里」） */
    suspend fun selectDevice(slotId: String?) {}
}

/** [PackageStore] 直接当 [ContentSlots]（没有界面要通知时用） */
class StoreSlots(private val store: PackageStore) : ContentSlots {
    override fun activeContentHash() = store.activeContentHash()
    override fun previousContentHash() = store.previousContentHash()
    override fun precheck(file: File, delta: Boolean, expectedContentHash: String) =
        store.precheck(FilePackageSource(file), delta, expectedContentHash)

    override suspend fun install(file: File, delta: Boolean) =
        if (delta) store.importDelta(FilePackageSource(file)) else store.importPackage(FilePackageSource(file))

    override suspend fun install(file: File, delta: Boolean, onFile: FileCheckListener) =
        if (delta) store.importDelta(FilePackageSource(file), onFile) else store.importPackage(FilePackageSource(file), onFile)

    override suspend fun switchBack() = store.rollback()

    override suspend fun selectDevice(slotId: String?) {
        store.selectSlot(slotId)
    }
}

/** 一次更新的结局 */
sealed interface UpdateOutcome {
    data class Succeeded(val result: UpdateContentResult) : UpdateOutcome
    data class Failed(val key: String, val message: String) : UpdateOutcome
}

/**
 * 网络下发（设备指令 updateContent，docs/历史/M3-实施计划.md §3.1）：
 * 本地已是目标 → 直接成功；上一槽就是目标（回滚）→ 本地切回；否则差分优先（基线 = 当前槽内容哈希），
 * 下载 → 预检（签名、内容哈希、差分基线；差分不能用时改下完整包）→（空闲时切换则等空闲）→ 导入并切换 → 结果。
 * 阶段进度经 [UpdateContentProgress] 报出（downloading 每 5% / 2 秒、verifying、waiting_idle、switching）。
 * 新的下发进来时，进行中的那次在下一块数据处停下（回 SUPERSEDED），已下的部分按哈希保留复用。
 * 同时把更细的进度（速度、剩余时间、当前文件、逐文件校验、退避重试）报给 [monitor]，终端进度页订阅它。
 */
class ContentUpdater(
    private val slots: ContentSlots,
    private val downloader: RangeDownloader,
    private val isIdle: () -> Boolean = { true },
    private val sleep: suspend (Long) -> Unit = { delay(it) },
    private val log: (String) -> Unit = {},
    val monitor: ContentSyncMonitor = ContentSyncMonitor(),
) {
    private val lock = Mutex()
    private val generation = AtomicLong()

    suspend fun update(params: UpdateContentParams, progress: (UpdateContentProgress) -> Unit): UpdateOutcome {
        val gen = generation.incrementAndGet()
        val superseded = { generation.get() != gen }
        return lock.withLock {
            try {
                run(params, progress, superseded).also { monitor.succeeded(params.releaseSeq) }
            } catch (e: SyncFailure) {
                log("内容更新失败 ${e.key}")
                monitor.failed(e.key, e.message)
                UpdateOutcome.Failed(e.key, e.message ?: e.key)
            }
        }
    }

    private suspend fun run(
        p: UpdateContentParams,
        progress: (UpdateContentProgress) -> Unit,
        superseded: () -> Boolean,
    ): UpdateOutcome {
        if (superseded()) throw SyncFailure(RangeDownloader.SUPERSEDED, "有新的下发要求，本次已放弃")
        // 先记设备位：设备换了位置而内容没变时，也要换「您在这里」
        slots.selectDevice(p.slotId)
        val current = slots.activeContentHash()
        if (current == p.contentHash) return done(p, UpdateContentResultVia.NONE)

        // 回滚：上一槽就是目标，不下载，直接切回
        if (slots.previousContentHash() == p.contentHash) {
            waitIdleIfAsked(p, UpdateContentProgressVia.FULL, 0, progress, superseded)
            progress(UpdateContentProgress(PackageSyncStage.SWITCHING, UpdateContentProgressVia.FULL, 0, 0))
            monitor.switching(UpdateContentProgressVia.FULL, p.releaseSeq, 0)
            val back = slots.switchBack()
            if (back != null && back.manifest.contentHash == p.contentHash) return done(p, UpdateContentResultVia.NONE)
            log("上一槽切不回去，改为下载")
        }

        val delta = p.deltas.firstOrNull { current != null && it.baseContentHash == current }
        if (delta != null) {
            val viaDelta = attempt(p, delta.url, delta.size, delta.sha256, true, progress, superseded)
            if (viaDelta != null) return viaDelta
            // 差分基线对不上（当前版本在下载期间变了等）：改下完整包
        }
        return attempt(p, p.full.url, p.full.size, p.full.sha256, false, progress, superseded)
            ?: throw SyncFailure("DELTA_BASE_MISMATCH", "完整包也无法应用")
    }

    /** 下载并切换。返回 null 表示差分基线不符、应改用完整包；其他失败抛 [SyncFailure]。 */
    private suspend fun attempt(
        p: UpdateContentParams,
        url: String,
        size: Long,
        sha256: String,
        delta: Boolean,
        progress: (UpdateContentProgress) -> Unit,
        superseded: () -> Boolean,
    ): UpdateOutcome? {
        val via = if (delta) UpdateContentProgressVia.DELTA else UpdateContentProgressVia.FULL
        downloader.prune(setOf(sha256))
        val file = downloader.fetch(
            url = url,
            size = size,
            sha256 = sha256,
            maxBytesPerSecond = p.maxBytesPerSecond,
            onProgress = { progress(UpdateContentProgress(PackageSyncStage.DOWNLOADING, via, it, size)) },
            cancelled = superseded,
            onBytes = { monitor.downloading(via, p.releaseSeq, it, size) },
            onRetry = { attempt, wait, reason -> monitor.retrying(attempt, wait, reason) },
        )
        monitor.downloading(via, p.releaseSeq, size, size, force = true)
        try {
            progress(UpdateContentProgress(PackageSyncStage.VERIFYING, via, size, size))
            monitor.verifying(via, p.releaseSeq, size, 0, 0, null)
            slots.precheck(file, delta, p.contentHash)?.let { failed ->
                if (delta && failed.errorKey in BASE_ERRORS) return null
                throw SyncFailure(mapKey(failed.errorKey), failed.detail)
            }
            waitIdleIfAsked(p, via, size, progress, superseded)
            progress(UpdateContentProgress(PackageSyncStage.SWITCHING, via, size, size))
            // 进度页：逐文件校验（备用槽里做，当前槽不动），全部通过后进入切换（翻指针 + 自检）
            monitor.verifying(via, p.releaseSeq, size, 0, 0, null)
            val onFile = FileCheckListener { checked, total, path ->
                if (checked >= total) monitor.switching(via, p.releaseSeq, size) else monitor.verifying(via, p.releaseSeq, size, checked, total, path)
            }
            return when (val r = slots.install(file, delta, onFile)) {
                is ImportResult.Activated -> checkHash(p, r.pkg, via)
                is ImportResult.Unchanged -> checkHash(p, r.pkg, via)
                is ImportResult.Failed -> {
                    if (delta && r.errorKey in BASE_ERRORS) return null
                    throw SyncFailure(mapKey(r.errorKey), r.detail)
                }
            }
        } finally {
            file.delete()
        }
    }

    private fun checkHash(p: UpdateContentParams, pkg: LoadedPackage, via: UpdateContentProgressVia): UpdateOutcome {
        if (pkg.manifest.contentHash != p.contentHash) throw SyncFailure("HASH_MISMATCH", "切换后的内容哈希与下发要求不一致")
        return done(p, if (via == UpdateContentProgressVia.DELTA) UpdateContentResultVia.DELTA else UpdateContentResultVia.FULL)
    }

    private suspend fun waitIdleIfAsked(
        p: UpdateContentParams,
        via: UpdateContentProgressVia,
        size: Long,
        progress: (UpdateContentProgress) -> Unit,
        superseded: () -> Boolean,
    ) {
        if (p.switchWhen != PackageSwitchWhen.IDLE || isIdle()) return
        progress(UpdateContentProgress(PackageSyncStage.WAITING_IDLE, via, size, size))
        monitor.waitingIdle(via, p.releaseSeq, size)
        while (!isIdle()) {
            if (superseded()) throw SyncFailure(RangeDownloader.SUPERSEDED, "有新的下发要求，本次已放弃")
            sleep(IDLE_POLL_MS)
        }
    }

    private fun done(p: UpdateContentParams, via: UpdateContentResultVia) =
        UpdateOutcome.Succeeded(UpdateContentResult(p.contentHash, p.releaseSeq, via))

    companion object {
        const val IDLE_POLL_MS = 1_000L
        private val BASE_ERRORS = setOf("DELTA_BASE_MISMATCH", "DELTA_NO_BASE")

        /** 包存储的错误键 → 后台错误目录（SYNC_ERROR_TEXT）里的键；其余原样上报 */
        fun mapKey(key: String): String = when (key) {
            "SIGNATURE_UNTRUSTED" -> "KEY_UNKNOWN"
            "SELF_CHECK_FAILED" -> "SWITCH_FAILED"
            else -> key
        }
    }
}
