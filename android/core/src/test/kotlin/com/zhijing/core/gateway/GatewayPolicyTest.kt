package com.zhijing.core.gateway

import com.zhijing.core.generated.protocol.DeviceCommandKind
import com.zhijing.core.generated.protocol.DeviceCommandPayload
import com.zhijing.core.generated.protocol.DeviceHeartbeatPayload
import com.zhijing.core.generated.protocol.DeviceNetwork
import com.zhijing.core.generated.protocol.DeviceNetworkType
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.protocol.ServerClock
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import kotlin.random.Random

class GatewayPolicyTest {
    @get:Rule
    val tmp = TemporaryFolder()

    @Test
    fun `退避 1 秒起 翻倍 上限 5 分钟 抖动 ±30%`() {
        val b = Backoff(random = Random(7))
        val first = b.next()
        assertTrue("$first", first in 700..1300)
        val second = b.next()
        assertTrue("$second", second in 1400..2600)
        repeat(20) { b.next() }
        val capped = b.next()
        assertTrue("$capped", capped in 210_000..390_000)
        b.reset()
        assertEquals(0, b.attempt)
        assertTrue(b.next() <= 1300)
    }

    @Test
    fun `关闭码各自处理`() {
        assertEquals(true, (CloseCodePolicy.decide(4401) as CloseAction.Reconnect).refreshToken)
        assertTrue(CloseCodePolicy.decide(4403) is CloseAction.ClearCredentials)
        val replaced = CloseCodePolicy.decide(4409)
        assertTrue(replaced is CloseAction.StandDown)
        assertEquals(CloseCodePolicy.REPLACED_RETRY_MS, (replaced as CloseAction.StandDown).retryAfterMs)
        assertEquals(30_000L, (CloseCodePolicy.decide(4429) as CloseAction.Reconnect).minDelayMs)
        assertEquals(false, (CloseCodePolicy.decide(1012) as CloseAction.Reconnect).refreshToken)
        assertTrue(CloseCodePolicy.decide(4408) is CloseAction.Reconnect)
        assertTrue(CloseCodePolicy.decide(4400) is CloseAction.Reconnect)
        assertTrue(CloseCodePolicy.decide(CloseCodePolicy.NETWORK_LOST) is CloseAction.Reconnect)
    }

    @Test
    fun `换令牌失败 只有吊销与退役清凭据 时钟偏差与校验失败重试`() {
        assertTrue(TokenFailurePolicy.clearsCredentials("DEVICE_CREDENTIAL_REVOKED"))
        assertTrue(TokenFailurePolicy.clearsCredentials("DEVICE_RETIRED"))
        assertFalse(TokenFailurePolicy.clearsCredentials("DEVICE_CLOCK_SKEW"))
        assertFalse(TokenFailurePolicy.clearsCredentials("DEVICE_AUTH_FAILED"))
        assertFalse(TokenFailurePolicy.clearsCredentials(null))
    }

    @Test
    fun `台账保留最近 500 条并在重启后恢复`() {
        val file = tmp.newFile("ledger.jsonl")
        val ledger = CommandLedger(file, capacity = 500)
        repeat(520) { ledger.record("cmd-$it", if (it % 2 == 0) "{\"ok\":$it}" else null) }
        assertEquals(500, ledger.size())
        assertNull(ledger.get("cmd-0"))
        val reloaded = CommandLedger(file, capacity = 500)
        assertEquals(500, reloaded.size())
        assertEquals("{\"ok\":518}", reloaded.get("cmd-518")!!.finalAck)
        assertNotNull(reloaded.get("cmd-519"))
        assertNull(reloaded.get("cmd-519")!!.finalAck)
    }

    private fun command(id: String, expiresAt: String) = DeviceCommandPayload(
        commandId = id,
        kind = DeviceCommandKind.SET_VOLUME,
        params = JsonObject(emptyMap()),
        issuedAt = "2026-11-08T04:00:00Z",
        expiresAt = expiresAt,
    )

    @Test
    fun `同一指令重复下发只执行一次 过期指令不执行`() = runTest {
        var executed = 0
        val clock = ServerClock { DeviceProtocol.parseIso("2026-11-08T04:01:00Z") }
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
                override suspend fun execute(command: DeviceCommandPayload): CommandOutcome {
                    executed++
                    return CommandOutcome.ok()
                }
            },
            ledger = CommandLedger(tmp.newFile("l.jsonl")),
            clock = clock,
            onRevoked = {},
        )
        val cmd = command("0196f0a0-0000-7000-8000-000000000001", "2026-11-08T04:10:00Z")
        client.handleCommand(cmd)
        client.handleCommand(cmd)
        assertEquals(1, executed)
        // 离线：received + succeeded + 重复时补发的 succeeded，都进回执队列
        assertEquals(3, client.pendingCount())

        client.handleCommand(command("0196f0a0-0000-7000-8000-000000000002", "2026-11-08T04:00:30Z"))
        assertEquals(1, executed)
        assertEquals(4, client.pendingCount())
    }
}
