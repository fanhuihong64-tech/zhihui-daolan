package com.zhijing.core.content

import com.zhijing.core.gateway.CommandExecutor
import com.zhijing.core.gateway.CommandLedger
import com.zhijing.core.gateway.CommandOutcome
import com.zhijing.core.gateway.GatewayClient
import com.zhijing.core.gateway.Telemetry
import com.zhijing.core.gateway.TokenProvider
import com.zhijing.core.generated.pkg.PackageDeltaOffer
import com.zhijing.core.generated.pkg.PackageDownload
import com.zhijing.core.generated.pkg.PackageSwitchWhen
import com.zhijing.core.generated.pkg.PackageSyncStage
import com.zhijing.core.generated.pkg.UpdateContentParams
import com.zhijing.core.generated.pkg.UpdateContentProgress
import com.zhijing.core.generated.pkg.UpdateContentProgressVia
import com.zhijing.core.generated.pkg.UpdateContentResultVia
import com.zhijing.core.generated.protocol.DeviceCommandKind
import com.zhijing.core.generated.protocol.DeviceCommandPayload
import com.zhijing.core.generated.protocol.DeviceHeartbeatPayload
import com.zhijing.core.generated.protocol.DeviceNetwork
import com.zhijing.core.generated.protocol.DeviceNetworkType
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.protocol.ServerClock
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.OkHttpClient
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64
import java.util.Collections
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/** 测试用内容包：拿夹具包的真实文件，改点位名、换版本号，用测试密钥（JDK Ed25519）重新签名 */
internal object TestPackages {
    private val pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
    val publicKey: ByteArray = pair.public.encoded.takeLast(32).toByteArray()
    val trust = PackageTrust(listOf(publicKey))
    private val fixture = TestPackages::class.java.classLoader!!.getResourceAsStream("fixture-v1.zip")!!.readBytes()
    private val pretty = Json { prettyPrint = true }

    class Built(val zip: ByteArray, val entries: Map<String, ByteArray>, val contentHash: String)

    fun unzip(bytes: ByteArray): LinkedHashMap<String, ByteArray> {
        val entries = linkedMapOf<String, ByteArray>()
        ZipInputStream(bytes.inputStream()).use { z ->
            while (true) {
                val e = z.nextEntry ?: break
                entries[e.name] = z.readBytes()
            }
        }
        return entries
    }

    fun zip(entries: Map<String, ByteArray>): ByteArray {
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { z ->
            for ((k, v) in entries) {
                z.putNextEntry(ZipEntry(k))
                z.write(v)
                z.closeEntry()
            }
        }
        return out.toByteArray()
    }

    private fun sign(message: ByteArray): String =
        Base64.getEncoder().encodeToString(Signature.getInstance("Ed25519").run { initSign(pair.private); update(message); sign() })

    /** 版本 [seq]：pois.json 里的 GATE A 改名为 GATE A<seq>（seq = 1 时内容同夹具）；[edit] 在签名前再改包内文件 */
    fun version(seq: Int, edit: (MutableMap<String, ByteArray>) -> Unit = {}): Built {
        val entries = unzip(fixture)
        if (seq > 1) entries["pois.json"] = entries["pois.json"]!!.toString(Charsets.UTF_8).replace("GATE A", "GATE A$seq").toByteArray()
        edit(entries)
        val manifest = Json.parseToJsonElement(entries["manifest.json"]!!.toString(Charsets.UTF_8)).jsonObject
        val files = manifest["files"]!!.jsonArray.map { f ->
            val path = f.jsonObject["path"]!!.jsonPrimitive.content
            val data = entries[path]!!
            JsonObject(f.jsonObject + mapOf("sha256" to JsonPrimitive(ContentFormat.sha256Hex(data)), "size" to JsonPrimitive(data.size)))
        }
        val hash = ContentFormat.contentHash(
            files.map { Triple(it["path"]!!.jsonPrimitive.content, it["sha256"]!!.jsonPrimitive.content, it["size"]!!.jsonPrimitive.content.toLong()) },
        )
        val next = JsonObject(
            manifest + mapOf(
                "files" to JsonArray(files),
                "contentHash" to JsonPrimitive(hash),
                "releaseSeq" to JsonPrimitive(seq),
                "keyId" to JsonPrimitive(ContentFormat.keyId(publicKey)),
            ),
        )
        val bytes = pretty.encodeToString(JsonObject.serializer(), next).toByteArray()
        entries["manifest.json"] = bytes
        entries["manifest.sig"] = sign(ContentFormat.signingMessage(bytes)).toByteArray()
        return Built(zip(entries), entries, hash)
    }

    /** 差分包：只带变化的 pois.json；[claimedBase] 可以故意写错 */
    fun delta(base: Built, target: Built, claimedBase: String = base.contentHash): ByteArray {
        val changed = target.entries.filter { (k, v) -> k.endsWith(".json") && k != "manifest.json" && !(base.entries[k]?.contentEquals(v) ?: false) }
        val added = changed.entries.joinToString(",") { (k, v) -> """{"path":"$k","sha256":"${ContentFormat.sha256Hex(v)}","size":${v.size},"role":"${k.removeSuffix(".json")}"}""" }
        val d = """{"format":"zhijing.package.delta","formatVersion":1,"projectId":"p","baseContentHash":"$claimedBase","targetContentHash":"${target.contentHash}","added":[$added],"removed":[]}"""
        return zip(
            linkedMapOf(
                "manifest.json" to target.entries["manifest.json"]!!,
                "manifest.sig" to target.entries["manifest.sig"]!!,
                "delta.json" to d.toByteArray(),
            ) + changed,
        )
    }
}

/** 按路径给字节的下载服务：认单段 Range（回 206 + Content-Range）；[cap] 限制每次最多回多少字节（模拟断线）；[failNext] 次请求回 503 */
internal class FileServer : Dispatcher() {
    val files = mutableMapOf<String, ByteArray>()
    val requests: MutableList<Pair<String, String?>> = Collections.synchronizedList(mutableListOf())

    @Volatile
    var cap = Int.MAX_VALUE

    @Volatile
    var failNext = 0

    override fun dispatch(request: RecordedRequest): MockResponse {
        val path = request.url.encodedPath
        val range = request.headers["Range"]
        requests += path to range
        if (failNext > 0) {
            failNext--
            return MockResponse.Builder().code(503).build()
        }
        val data = files[path] ?: return MockResponse.Builder().code(404).build()
        val start = range?.let { Regex("""bytes=(\d+)-""").find(it)?.groupValues?.get(1)?.toInt() } ?: 0
        if (start >= data.size) return MockResponse.Builder().code(416).build()
        val end = minOf(data.size, start + cap)
        return MockResponse.Builder()
            .code(if (range != null) 206 else 200)
            .addHeader("Content-Range", "bytes $start-${end - 1}/${data.size}")
            .body(Buffer().write(data, start, end - start))
            .build()
    }
}

class ContentUpdaterTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val server = MockWebServer()
    private val files = FileServer()
    private val http = OkHttpClient()
    private val v1 = TestPackages.version(1)
    private val v2 = TestPackages.version(2)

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

    private fun offer(path: String, bytes: ByteArray, sha: String = ContentFormat.sha256Hex(bytes)) = PackageDownload(url(path), bytes.size.toLong(), sha)

    private fun params(
        target: TestPackages.Built,
        seq: Long,
        full: PackageDownload,
        deltas: List<PackageDeltaOffer> = emptyList(),
        switchWhen: PackageSwitchWhen = PackageSwitchWhen.IMMEDIATE,
    ) = UpdateContentParams("r$seq", "o$seq", seq, target.contentHash, full, deltas, switchWhen, null)

    private class Rig(val store: PackageStore, val downloader: RangeDownloader, val updater: ContentUpdater)

    private fun rig(name: String, free: Long = Long.MAX_VALUE, idle: () -> Boolean = { true }): Rig {
        val store = PackageStore(File(tmp.root, "$name/content"), TestPackages.trust)
        val downloader = RangeDownloader(http, File(tmp.root, "$name/download"), freeBytes = { free }, sleep = {})
        return Rig(store, downloader, ContentUpdater(StoreSlots(store), downloader, isIdle = idle, sleep = {}))
    }

    @Test
    fun `Range 分段续传 重启后从已下字节继续`() = runBlocking {
        val r = rig("resume")
        // 上次下到 1000 字节时断电：.part 里留着前 1000 字节
        val sha = ContentFormat.sha256Hex(v1.zip)
        File(tmp.root, "resume/download").mkdirs()
        r.downloader.partFile(sha).writeBytes(v1.zip.copyOfRange(0, 1000))
        files.cap = 4096 // 每次连接只给 4 KB 就断
        val seen = mutableListOf<Long>()
        val file = r.downloader.fetch(url("/v1.zip"), v1.zip.size.toLong(), sha, null, { seen += it })
        assertEquals(sha, ContentFormat.sha256Hex(file))
        assertEquals("bytes=1000-", files.requests.first().second)
        assertEquals("bytes=5096-", files.requests[1].second)
        assertTrue(files.requests.size >= (v1.zip.size - 1000) / 4096)
        assertEquals(1000L, seen.first())
        assertEquals(v1.zip.size.toLong(), seen.last())
        assertTrue(seen.zipWithNext().all { (a, b) -> b > a })
        assertFalse(r.downloader.partFile(sha).exists())
    }

    @Test
    fun `存储空间不足 不下载 回 DISK_FULL`() = runBlocking {
        val r = rig("disk", free = v1.zip.size.toLong()) // 需要 ×2
        val out = r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip))) {}
        assertEquals("DISK_FULL", (out as UpdateOutcome.Failed).key)
        assertTrue(files.requests.isEmpty())
        assertNull(r.store.active())
    }

    @Test
    fun `整包哈希不符 拒收并删掉坏文件`() = runBlocking {
        val r = rig("hash")
        val wrong = "0".repeat(64)
        val out = r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip, sha = wrong))) {}
        assertEquals("HASH_MISMATCH", (out as UpdateOutcome.Failed).key)
        assertFalse(r.downloader.partFile(wrong).exists())
        assertNull(r.store.active())

        // 内容哈希与下发要求不一致（包是好的，但不是要的那个版本）
        val mismatched = UpdateContentParams("r", "o", 2, v2.contentHash, offer("/v1.zip", v1.zip), emptyList(), PackageSwitchWhen.IMMEDIATE, null)
        assertEquals("HASH_MISMATCH", (r.updater.update(mismatched) {} as UpdateOutcome.Failed).key)
        assertNull(r.store.active())
    }

    @Test
    fun `差分优先 基线不符时改下完整包`() = runBlocking {
        val r = rig("delta")
        assertTrue(r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip))) {} is UpdateOutcome.Succeeded)

        // 正常差分：只下差分包
        val good = TestPackages.delta(v1, v2)
        files.files["/d-good.zip"] = good
        files.requests.clear()
        val ok = r.updater.update(
            params(v2, 2, offer("/v2.zip", v2.zip), listOf(PackageDeltaOffer(url("/d-good.zip"), good.size.toLong(), ContentFormat.sha256Hex(good), v1.contentHash))),
        ) {}
        assertTrue(ok.toString(), ok is UpdateOutcome.Succeeded)
        assertEquals(UpdateContentResultVia.DELTA, (ok as UpdateOutcome.Succeeded).result.via)
        assertEquals(listOf("/d-good.zip"), files.requests.map { it.first }.distinct())
        assertEquals(v2.contentHash, r.store.activeContentHash())

        // 要约说基线是当前版本，包里的 delta.json 却是别的基线：预检拒掉差分，改下完整包
        val r2 = rig("delta2")
        r2.updater.update(params(v1, 1, offer("/v1.zip", v1.zip))) {}
        val bad = TestPackages.delta(v1, v2, claimedBase = "f".repeat(64))
        files.files["/d-bad.zip"] = bad
        files.requests.clear()
        val fell = r2.updater.update(
            params(v2, 2, offer("/v2.zip", v2.zip), listOf(PackageDeltaOffer(url("/d-bad.zip"), bad.size.toLong(), ContentFormat.sha256Hex(bad), v1.contentHash))),
        ) {}
        assertTrue(fell.toString(), fell is UpdateOutcome.Succeeded)
        assertEquals(UpdateContentResultVia.FULL, (fell as UpdateOutcome.Succeeded).result.via)
        assertEquals(listOf("/d-bad.zip", "/v2.zip"), files.requests.map { it.first }.distinct())
        assertEquals(v2.contentHash, r2.store.activeContentHash())

        // 没有与当前版本匹配的差分：直接完整包
        val r3 = rig("delta3")
        files.requests.clear()
        val none = r3.updater.update(
            params(v2, 2, offer("/v2.zip", v2.zip), listOf(PackageDeltaOffer(url("/d-good.zip"), good.size.toLong(), ContentFormat.sha256Hex(good), v1.contentHash))),
        ) {}
        assertEquals(UpdateContentResultVia.FULL, (none as UpdateOutcome.Succeeded).result.via)
        assertEquals(listOf("/v2.zip"), files.requests.map { it.first }.distinct())
    }

    @Test
    fun `回滚目标是上一槽 本地切回不下载`() = runBlocking {
        val r = rig("rollback")
        r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip))) {}
        r.updater.update(params(v2, 2, offer("/v2.zip", v2.zip))) {}
        assertEquals(v1.contentHash, r.store.previousContentHash())
        files.requests.clear()
        val stages = mutableListOf<PackageSyncStage>()
        val back = r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip))) { stages += it.stage }
        assertEquals(UpdateContentResultVia.NONE, (back as UpdateOutcome.Succeeded).result.via)
        assertEquals(1L, back.result.releaseSeq)
        assertTrue(files.requests.isEmpty())
        assertEquals(listOf(PackageSyncStage.SWITCHING), stages)
        assertEquals(v1.contentHash, r.store.activeContentHash())
        assertEquals(v2.contentHash, r.store.previousContentHash())
        // 已是目标版本：直接成功
        val same = r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip))) { stages += it.stage }
        assertEquals(UpdateContentResultVia.NONE, (same as UpdateOutcome.Succeeded).result.via)
        assertEquals(1, stages.size)
    }

    @Test
    fun `回执序列 下载百分比 校验 等空闲 切换`() = runBlocking {
        var idleChecks = 0
        val r = rig("acks", idle = { idleChecks++ >= 3 })
        files.cap = 2048
        val steps = mutableListOf<UpdateContentProgress>()
        val out = r.updater.update(params(v1, 1, offer("/v1.zip", v1.zip), switchWhen = PackageSwitchWhen.IDLE)) { steps += it }
        assertTrue(out is UpdateOutcome.Succeeded)
        val stages = steps.map { it.stage }.distinct()
        assertEquals(listOf(PackageSyncStage.DOWNLOADING, PackageSyncStage.VERIFYING, PackageSyncStage.WAITING_IDLE, PackageSyncStage.SWITCHING), stages)
        val downloads = steps.filter { it.stage == PackageSyncStage.DOWNLOADING }
        assertEquals(0L, downloads.first().bytes)
        assertEquals(v1.zip.size.toLong(), downloads.last().bytes)
        assertTrue(downloads.size in 3..25) // 每 5% 最多一次
        assertTrue(steps.all { it.via == UpdateContentProgressVia.FULL && it.total == v1.zip.size.toLong() })
        // 编码成回执 result 与契约字段一致
        val json = DeviceProtocol.json.encodeToJsonElement(UpdateContentProgress.serializer(), steps.last()).jsonObject
        assertEquals("switching", json["stage"]!!.jsonPrimitive.content)
        assertEquals("full", json["via"]!!.jsonPrimitive.content)
    }
}

class LongCommandTest {
    @get:Rule
    val tmp = TemporaryFolder()

    @Test
    fun `长任务执行中被打断 再次下发时重新执行 其他指令仍回 interrupted`() = runBlocking {
        var executed = 0
        val progress = mutableListOf<JsonObject>()
        val ledger = CommandLedger(tmp.newFile("l.jsonl"))
        val client = GatewayClient(
            http = OkHttpClient(),
            tokens = object : TokenProvider {
                override suspend fun token(forceNew: Boolean) = error("不连接")
                override fun clear() = Unit
            },
            gatewayUrl = { "ws://localhost/v1/device/connect" },
            telemetry = object : Telemetry {
                override suspend fun heartbeat(seq: Long, clockSkewMs: Long?) =
                    DeviceHeartbeatPayload(seq = seq, uptimeSeconds = 1, network = DeviceNetwork(DeviceNetworkType.UNKNOWN), appVersion = "test")
            },
            executor = object : CommandExecutor {
                override suspend fun execute(command: DeviceCommandPayload): CommandOutcome = error("应走带进度的版本")
                override suspend fun execute(command: DeviceCommandPayload, progress: (JsonObject) -> Unit): CommandOutcome {
                    executed++
                    progress(JsonObject(mapOf("stage" to JsonPrimitive("downloading"))))
                    return CommandOutcome.ok()
                }

                override fun isLongRunning(kind: DeviceCommandKind) = kind == DeviceCommandKind.UPDATE_CONTENT
            },
            ledger = ledger,
            clock = ServerClock { DeviceProtocol.parseIso("2026-11-08T04:01:00.000Z") },
            onRevoked = {},
        )
        fun cmd(id: String, kind: DeviceCommandKind) = DeviceCommandPayload(
            commandId = id,
            kind = kind,
            params = JsonObject(emptyMap()),
            issuedAt = "2026-11-08T04:00:00.000Z",
            expiresAt = "2026-11-15T04:00:00.000Z",
        )
        // 上次执行到一半进程没了：台账里只有「收到」
        ledger.record("u1", null)
        client.handleCommand(cmd("u1", DeviceCommandKind.UPDATE_CONTENT))
        assertEquals(1, executed)
        // 离线：received + succeeded 进队列，中间进度不排队
        assertEquals(2, client.pendingCount())
        // 已有最终回执：不再执行
        client.handleCommand(cmd("u1", DeviceCommandKind.UPDATE_CONTENT))
        assertEquals(1, executed)
        // 普通指令仍按原规则回 interrupted
        ledger.record("v1", null)
        client.handleCommand(cmd("v1", DeviceCommandKind.SET_VOLUME))
        assertEquals(1, executed)
        assertTrue(progress.isEmpty())
    }
}
