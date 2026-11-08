package com.zhijing.core.activation

import com.zhijing.core.generated.protocol.DeviceActivateRequest
import com.zhijing.core.generated.protocol.DeviceContentDesiredRequest
import com.zhijing.core.generated.protocol.DeviceContentDesiredResponse
import com.zhijing.core.generated.protocol.DevicePollRequest
import com.zhijing.core.generated.protocol.DevicePollResponse
import com.zhijing.core.generated.protocol.DeviceRegisterRequest
import com.zhijing.core.generated.protocol.DeviceRegisterResponse
import com.zhijing.core.generated.protocol.DeviceRotateRequest
import com.zhijing.core.generated.protocol.DeviceRotateResponse
import com.zhijing.core.generated.protocol.DeviceTokenRequest
import com.zhijing.core.generated.protocol.DeviceTokenResponse
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.protocol.ServerClock
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** 匿名期接口（注册、长轮询、激活码激活、换令牌）。抽成接口便于单测。 */
interface DeviceAuthTransport {
    suspend fun register(request: DeviceRegisterRequest): DeviceRegisterResponse
    suspend fun poll(request: DevicePollRequest): DevicePollResponse
    suspend fun activate(request: DeviceActivateRequest): DevicePollResponse
    suspend fun token(request: DeviceTokenRequest): DeviceTokenResponse
}

/** 激活后的维护接口：凭据轮换（双签）、本机应有的内容版本。与 [DeviceAuthTransport] 分开，单测各自替身。 */
interface DeviceUpkeepTransport {
    suspend fun rotate(request: DeviceRotateRequest): DeviceRotateResponse
    suspend fun content(request: DeviceContentDesiredRequest): DeviceContentDesiredResponse
}

/** 服务端按错误目录返回的错误：只带 key（code）与参数。 */
class DeviceApiException(
    val status: Int,
    val code: String?,
    val retryAfterSeconds: Long? = null,
) : IOException("HTTP $status ${code.orEmpty()}")

/** 服务器地址还没配置（构建默认为空，且没有经 U 盘 / 扫码配网写入） */
class ServerNotConfiguredException : IOException("未配置服务器地址")

/** 错误目录 key → 终端上显示的原因（与 @zhijing/contract 错误目录同义，界面不出现错误码）。 */
object DeviceErrorText {
    fun of(error: Throwable): String = when (error) {
        is ServerNotConfiguredException -> "还没有配置服务器地址"
        is DeviceApiException -> when (error.code) {
            "RATE_LIMITED" -> "操作太频繁，稍后自动重试"
            "ACTIVATION_CODE_INVALID" -> "激活码不正确、已使用、已作废或已过期"
            "DEVICE_REGISTRATION_INVALID" -> "终端注册已失效，正在重新注册"
            "DEVICE_AUTH_FAILED" -> "设备身份校验失败"
            "DEVICE_QUOTA_EXCEEDED" -> "在役设备数已达授权上限，请先在后台退役不用的设备"
            "DEVICE_SLOT_OCCUPIED" -> "这个设备位上已经有一台在役设备"
            "DEVICE_RETIRED" -> "设备已退役"
            "DEVICE_CREDENTIAL_REVOKED" -> "设备凭据已被吊销"
            "DEVICE_CLOCK_SKEW" -> "终端时间与服务器相差太大，已校准后重试"
            else -> if (error.status >= 500) "激活服务暂时不可用" else "激活服务拒绝了请求"
        }
        else -> "连不上激活服务"
    }
}

/**
 * OkHttp 实现。每个响应（含错误）的 Date 头都用来校准 [ServerClock]。
 * 长轮询单轮最长 25 秒，读超时放到 40 秒；协程取消时取消底层请求。
 */
class DeviceAuthApi(
    http: OkHttpClient,
    private val baseUrl: () -> String?,
    private val clock: ServerClock,
) : DeviceAuthTransport, DeviceUpkeepTransport {
    private val client = http.newBuilder().readTimeout(40, TimeUnit.SECONDS).callTimeout(45, TimeUnit.SECONDS).build()

    override suspend fun register(request: DeviceRegisterRequest): DeviceRegisterResponse =
        post("/v1/device-auth/register", request, DeviceRegisterRequest.serializer(), DeviceRegisterResponse.serializer())

    override suspend fun poll(request: DevicePollRequest): DevicePollResponse =
        post("/v1/device-auth/poll", request, DevicePollRequest.serializer(), DevicePollResponse.serializer())

    override suspend fun activate(request: DeviceActivateRequest): DevicePollResponse =
        post("/v1/device-auth/activate", request, DeviceActivateRequest.serializer(), DevicePollResponse.serializer())

    override suspend fun token(request: DeviceTokenRequest): DeviceTokenResponse =
        post("/v1/device-auth/token", request, DeviceTokenRequest.serializer(), DeviceTokenResponse.serializer())

    override suspend fun rotate(request: DeviceRotateRequest): DeviceRotateResponse =
        post("/v1/device-auth/rotate", request, DeviceRotateRequest.serializer(), DeviceRotateResponse.serializer())

    override suspend fun content(request: DeviceContentDesiredRequest): DeviceContentDesiredResponse =
        post("/v1/device-auth/content", request, DeviceContentDesiredRequest.serializer(), DeviceContentDesiredResponse.serializer())

    private suspend fun <Req, Res> post(path: String, body: Req, reqSer: KSerializer<Req>, resSer: KSerializer<Res>): Res {
        val base = baseUrl()?.trimEnd('/')?.takeIf { it.isNotBlank() } ?: throw ServerNotConfiguredException()
        val request = Request.Builder()
            .url(base + path)
            .post(DeviceProtocol.json.encodeToString(reqSer, body).toRequestBody(JSON))
            .header("Accept", "application/json")
            .build()
        val response = client.newCall(request).await()
        return response.use { res ->
            res.headers.getDate("Date")?.let { clock.observeCoarse(it.time) }
            val text = res.body.string()
            if (!res.isSuccessful) throw parseError(res, text)
            DeviceProtocol.json.decodeFromString(resSer, text)
        }
    }

    private fun parseError(res: Response, text: String): DeviceApiException {
        val obj = runCatching { DeviceProtocol.json.parseToJsonElement(text) as? JsonObject }.getOrNull()
        val code = obj?.get("code")?.jsonPrimitive?.content
        val data = obj?.get("data") as? JsonObject
        val retry = data?.get("retryAfterSeconds")?.jsonPrimitive?.longOrNull
            ?: res.header("Retry-After")?.toLongOrNull()
        return DeviceApiException(res.code, code, retry)
    }

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()
    }
}

/** 可取消的 OkHttp 调用 */
suspend fun Call.await(): Response = suspendCancellableCoroutine { cont ->
    cont.invokeOnCancellation { runCatching { cancel() } }
    enqueue(object : Callback {
        override fun onResponse(call: Call, response: Response) {
            cont.resume(response)
        }

        override fun onFailure(call: Call, e: IOException) {
            if (!cont.isCancelled) cont.resumeWithException(e)
        }
    })
}
