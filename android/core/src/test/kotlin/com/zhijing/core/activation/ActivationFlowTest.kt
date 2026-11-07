package com.zhijing.core.activation

import com.zhijing.core.generated.protocol.DeviceActivateRequest
import com.zhijing.core.generated.protocol.DeviceActivation
import com.zhijing.core.generated.protocol.DeviceHardware
import com.zhijing.core.generated.protocol.DevicePollRequest
import com.zhijing.core.generated.protocol.DevicePollResponse
import com.zhijing.core.generated.protocol.DevicePollResponseState
import com.zhijing.core.generated.protocol.DevicePublicKey
import com.zhijing.core.generated.protocol.DevicePublicKeyAlgorithm
import com.zhijing.core.generated.protocol.DeviceRegisterRequest
import com.zhijing.core.generated.protocol.DeviceRegisterResponse
import com.zhijing.core.generated.protocol.DeviceScreen
import com.zhijing.core.generated.protocol.DeviceTokenRequest
import com.zhijing.core.generated.protocol.DeviceTokenResponse
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.protocol.ServerClock
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ActivationFlowTest {
    private val activation = DeviceActivation(
        deviceId = "dev", credentialId = "cred", tenantId = "t", projectId = "p",
        projectName = "测试项目", slotId = "s", slotName = "测试设备位", gatewayUrl = null,
    )

    private val request = DeviceRegisterRequest(
        hardware = DeviceHardware("fp", "model", osVersion = "Android", appVersion = "test", screen = DeviceScreen(1080, 1920)),
        publicKey = DevicePublicKey(DevicePublicKeyAlgorithm.ES256, "spki"),
    )

    private class Fake(val scope: TestScope) : DeviceAuthTransport {
        val now get() = scope.testScheduler.currentTime
        var registers = 0
        var activateAt: Long? = null
        var activateCalls = 0
        var goodCode = "ABCD2345EFGH"
        var activation: DeviceActivation? = null

        override suspend fun register(request: DeviceRegisterRequest): DeviceRegisterResponse {
            registers++
            return DeviceRegisterResponse(
                registrationId = "reg-$registers",
                pollToken = "pt-$registers",
                deviceCode = if (registers == 1) "AAAA2222" else "BBBB3333",
                expiresAt = DeviceProtocol.iso(now + 600_000),
                claimUrl = null,
                pollWaitSeconds = 25,
            )
        }

        override suspend fun poll(request: DevicePollRequest): DevicePollResponse {
            val until = now + request.waitSeconds * 1000
            while (now < until) {
                if (activateAt?.let { now >= it } == true) return DevicePollResponse(DevicePollResponseState.ACTIVATED, activation)
                delay(1_000)
            }
            return DevicePollResponse(DevicePollResponseState.PENDING)
        }

        override suspend fun activate(request: DeviceActivateRequest): DevicePollResponse {
            activateCalls++
            if (request.activationCode != goodCode) throw DeviceApiException(400, "ACTIVATION_CODE_INVALID")
            return DevicePollResponse(DevicePollResponseState.ACTIVATED, activation)
        }

        override suspend fun token(request: DeviceTokenRequest): DeviceTokenResponse = error("不用")
    }

    private fun TestScope.flow(fake: Fake, saved: MutableList<DeviceActivation>) = ActivationFlow(
        transport = fake,
        buildRegistration = { request },
        clock = ServerClock { testScheduler.currentTime },
        onActivated = { saved += it },
    )

    @Test
    fun `设备码到期前 1 分钟自动重新注册换码`() = runTest {
        val fake = Fake(this)
        val flow = flow(fake, mutableListOf())
        backgroundScope.launch { flow.run() }
        runCurrent()
        assertEquals("AAAA2222", (flow.state.value as ActivationUi.Waiting).deviceCode)
        advanceTimeBy(8 * 60_000L)
        assertEquals(1, fake.registers)
        advanceTimeBy(2 * 60_000L)
        assertEquals(2, fake.registers)
        assertEquals("BBBB3333", (flow.state.value as ActivationUi.Waiting).deviceCode)
    }

    @Test
    fun `后台认领后长轮询返回激活结果并保存`() = runTest {
        val fake = Fake(this).apply {
            activation = this@ActivationFlowTest.activation
            activateAt = 30_000
        }
        val saved = mutableListOf<DeviceActivation>()
        val flow = flow(fake, saved)
        val result = async { flow.run() }
        advanceTimeBy(40_000)
        assertTrue(result.isCompleted)
        assertEquals("dev", result.await().deviceId)
        assertEquals(1, saved.size)
        assertTrue(flow.state.value is ActivationUi.Activated)
    }

    @Test
    fun `激活码输错 5 次冷却 冷却中不再请求服务端`() = runTest {
        val fake = Fake(this).apply { activation = this@ActivationFlowTest.activation }
        val flow = flow(fake, mutableListOf())
        backgroundScope.launch { flow.run() }
        runCurrent()
        val results = (1..5).map { flow.activateWithCode("abcd-2345-efgj") }
        assertEquals(CodeAttempt.Invalid(4), results[0])
        assertEquals(CodeAttempt.Invalid(1), results[3])
        assertTrue(results[4] is CodeAttempt.CoolingDown)
        assertEquals(5, fake.activateCalls)
        assertTrue(flow.activateWithCode("ABCD-2345-EFGH") is CodeAttempt.CoolingDown)
        assertEquals(5, fake.activateCalls)
        assertTrue(flow.activateWithCode("ABCD-2345-EFG0") is CodeAttempt.Malformed)
    }

    @Test
    fun `激活码正确直接激活`() = runTest {
        val fake = Fake(this).apply { activation = this@ActivationFlowTest.activation }
        val saved = mutableListOf<DeviceActivation>()
        val flow = flow(fake, saved)
        val run = async { flow.run() }
        runCurrent()
        assertTrue(flow.activateWithCode("abcd 2345 efgh") is CodeAttempt.Success)
        runCurrent()
        assertTrue(run.isCompleted)
        assertEquals(1, saved.size)
    }
}
