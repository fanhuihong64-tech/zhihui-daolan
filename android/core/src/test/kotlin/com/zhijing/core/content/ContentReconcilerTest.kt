package com.zhijing.core.content

import com.zhijing.core.activation.DeviceUpkeepTransport
import com.zhijing.core.gateway.GrantedToken
import com.zhijing.core.gateway.TokenProvider
import com.zhijing.core.generated.protocol.DeviceContentDesiredRequest
import com.zhijing.core.generated.protocol.DeviceContentDesiredResponse
import com.zhijing.core.generated.protocol.DeviceContentState
import com.zhijing.core.generated.protocol.DeviceContentTrigger
import com.zhijing.core.generated.protocol.DeviceRotateRequest
import com.zhijing.core.generated.protocol.DeviceRotateResponse
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import org.junit.Assert.assertEquals
import org.junit.Test

class ContentReconcilerTest {
    private class Api(val answer: DeviceContentDesiredResponse) : DeviceUpkeepTransport {
        val asked = mutableListOf<DeviceContentDesiredRequest>()
        override suspend fun rotate(request: DeviceRotateRequest): DeviceRotateResponse = error("不该调用")
        override suspend fun content(request: DeviceContentDesiredRequest): DeviceContentDesiredResponse {
            asked += request
            return answer
        }
    }

    private val tokens = object : TokenProvider {
        override suspend fun token(forceNew: Boolean) = GrantedToken("access-token-0123456789", Long.MAX_VALUE, null)
        override fun clear() = Unit
    }

    @Test
    fun `首次连上为 boot 之后为 reconnect 带当前内容哈希`() = runTest {
        val api = Api(DeviceContentDesiredResponse(state = DeviceContentState.CURRENT, releaseSeq = 3, contentHash = "abc"))
        var hash: String? = null
        val r = ContentReconciler(api, tokens) { hash }
        r.reconcile(r.nextOnlineTrigger())
        hash = "abc"
        r.reconcile(r.nextOnlineTrigger())
        r.reconcile(DeviceContentTrigger.COMMAND)
        assertEquals(listOf(DeviceContentTrigger.BOOT, DeviceContentTrigger.RECONNECT, DeviceContentTrigger.COMMAND), api.asked.map { it.trigger })
        assertEquals(listOf(null, "abc", "abc"), api.asked.map { it.contentHash })
        assertEquals("access-token-0123456789", api.asked.first().accessToken)
    }

    @Test
    fun `回执结果带对账状态 版本与承载指令`() {
        val res = ContentReconciler.resultOf(
            DeviceContentDesiredResponse(
                state = DeviceContentState.UPDATE,
                releaseSeq = 4,
                contentHash = "def",
                commandId = "0196f0a0-0000-7000-8000-0000000000e1",
            ),
        )
        assertEquals("update", res["state"]!!.jsonPrimitive.content)
        assertEquals(4L, res["releaseSeq"]!!.jsonPrimitive.longOrNull)
        assertEquals("0196f0a0-0000-7000-8000-0000000000e1", res["commandId"]!!.jsonPrimitive.content)
    }
}
