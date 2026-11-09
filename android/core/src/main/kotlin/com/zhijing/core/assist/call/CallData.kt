package com.zhijing.core.assist.call

import com.zhijing.core.generated.protocol.AssistIceServer
import com.zhijing.core.generated.protocol.AssistSignalKind
import com.zhijing.core.generated.protocol.AssistSignalPayload
import com.zhijing.core.generated.protocol.AssistSignalPayloadMedia
import com.zhijing.core.generated.protocol.DeviceMessageType
import com.zhijing.core.protocol.DeviceProtocol
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/** 一条 ICE 候选（与浏览器 RTCIceCandidateInit 同字段） */
data class IceCandidateData(val candidate: String, val sdpMid: String?, val sdpMLineIndex: Int?)

/**
 * 通话信令 data 的读写（契约 AssistSignalPayload.data 的约定）：
 * ring { iceServers, ttlSeconds }；offer / answer { type, sdp }；candidate { candidate, sdpMid, sdpMLineIndex }；
 * degrade { reason }；hangup { reason }。读不了的字段按缺省处理，不抛异常。
 */
object CallData {
    /** 网关对单条信令 payload 的上限（与网关 assistsig 一致） */
    const val MAX_PAYLOAD_BYTES = 32 * 1024

    /** 终端发 degrade 的原因（与后台一致） */
    const val DEGRADE_WEAK_NETWORK = "weak_network"

    fun iceServers(data: JsonObject?): List<AssistIceServer> {
        val arr = data?.get("iceServers") as? JsonArray ?: return emptyList()
        return runCatching { DeviceProtocol.json.decodeFromJsonElement(ListSerializer(AssistIceServer.serializer()), arr) }
            .getOrDefault(emptyList())
            .filter { it.urls.isNotEmpty() }
    }

    fun ttlSeconds(data: JsonObject?): Long? = runCatching { data?.get("ttlSeconds")?.jsonPrimitive?.content?.toLong() }.getOrNull()

    /** offer 的 SDP；type 写了但不是 offer、或 sdp 为空时为 null */
    fun offerSdp(data: JsonObject?): String? {
        data ?: return null
        val type = (data["type"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        if (type != null && type != "offer") return null
        return (data["sdp"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() }
    }

    fun candidate(data: JsonObject?): IceCandidateData? {
        data ?: return null
        val c = (data["candidate"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
        // 空串是「候选收完」标记，不用加
        if (c.isBlank()) return null
        val mid = (data["sdpMid"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        val index = (data["sdpMLineIndex"] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.intOrNull
        if (mid == null && index == null) return null
        return IceCandidateData(c, mid, index)
    }

    fun reason(data: JsonObject?): String? = (data?.get("reason") as? JsonPrimitive)?.takeIf { it.isString }?.content

    fun answer(sdp: String): JsonObject = buildJsonObject {
        put("type", "answer")
        put("sdp", sdp)
    }

    fun candidate(c: IceCandidateData): JsonObject = buildJsonObject {
        put("candidate", c.candidate)
        if (c.sdpMid != null) put("sdpMid", c.sdpMid) else put("sdpMid", JsonNull)
        if (c.sdpMLineIndex != null) put("sdpMLineIndex", c.sdpMLineIndex) else put("sdpMLineIndex", JsonNull)
    }

    fun withReason(reason: String): JsonObject = buildJsonObject { put("reason", reason) }

    fun payload(requestId: String, callId: String, kind: AssistSignalKind, media: AssistSignalPayloadMedia, data: JsonObject?) =
        AssistSignalPayload(requestId = requestId, callId = callId, kind = kind, media = media, data = data)

    /** 编成网关消息后的字节数（判断是否超过 32KB） */
    fun encodedBytes(p: AssistSignalPayload): Int = DeviceProtocol.payload(p).toString().toByteArray(Charsets.UTF_8).size

    /** 上行：交给「只在在线时发」的网关发送函数 */
    fun send(sendLive: (DeviceMessageType, JsonObject) -> Boolean, p: AssistSignalPayload): Boolean =
        sendLive(DeviceMessageType.ASSIST_SIGNAL, DeviceProtocol.payload(p))
}
