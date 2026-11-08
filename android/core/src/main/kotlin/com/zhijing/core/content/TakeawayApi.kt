package com.zhijing.core.content

import com.zhijing.core.activation.DeviceApiException
import com.zhijing.core.activation.ServerNotConfiguredException
import com.zhijing.core.activation.await
import com.zhijing.core.gateway.TokenProvider
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/**
 * 扫码带走（docs/终端体验设计.md §6.5）：终端用设备访问令牌向 api 换一个一次性短链（7 天有效），屏上显示成二维码。
 * 短链里只有 ID；手机打开的 H5 从已发布版本取点位详情、讲解音频与路线，不需要登录、不收集访客信息。
 */
@Serializable
data class TakeawayRequest(
    val accessToken: String,
    val releaseSeq: Long? = null,
    val poiIds: List<String>,
    val route: Boolean,
    val startNodeId: String? = null,
    val accessible: Boolean = false,
    val optimizeOrder: Boolean = false,
    val lang: String,
)

@Serializable
data class TakeawayLink(val token: String, val url: String, val expiresAt: String)

/** 生成短链；抽成接口便于截图测试换成固定结果 */
interface TakeawayLinks {
    /** 失败时抛出（断网、服务端拒绝）；界面据此显示「联网后可用」 */
    suspend fun create(poiIds: List<String>, route: Boolean, startNodeId: String?, accessible: Boolean, optimizeOrder: Boolean, lang: String, releaseSeq: Long?): TakeawayLink
}

class TakeawayApi(
    http: OkHttpClient,
    private val baseUrl: () -> String?,
    private val tokens: TokenProvider,
) : TakeawayLinks {
    private val client = http.newBuilder().callTimeout(15, TimeUnit.SECONDS).build()
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    override suspend fun create(
        poiIds: List<String>,
        route: Boolean,
        startNodeId: String?,
        accessible: Boolean,
        optimizeOrder: Boolean,
        lang: String,
        releaseSeq: Long?,
    ): TakeawayLink {
        val base = baseUrl()?.trimEnd('/')?.takeIf { it.isNotBlank() } ?: throw ServerNotConfiguredException()
        val token = tokens.token(forceNew = false).token
        val body = TakeawayRequest(token, releaseSeq, poiIds, route, startNodeId, accessible, optimizeOrder, lang)
        val request = Request.Builder()
            .url("$base/v1/takeaways")
            .post(json.encodeToString(TakeawayRequest.serializer(), body).toRequestBody("application/json; charset=utf-8".toMediaType()))
            .header("Accept", "application/json")
            .build()
        return client.newCall(request).await().use { res ->
            val text = res.body.string()
            if (!res.isSuccessful) {
                val code = runCatching { (json.parseToJsonElement(text) as? JsonObject)?.get("code")?.jsonPrimitive?.content }.getOrNull()
                throw DeviceApiException(res.code, code)
            }
            json.decodeFromString(TakeawayLink.serializer(), text)
        }
    }
}
