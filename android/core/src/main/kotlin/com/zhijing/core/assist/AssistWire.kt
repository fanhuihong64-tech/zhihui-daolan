package com.zhijing.core.assist

import com.zhijing.core.generated.protocol.AssistAckPayload
import com.zhijing.core.generated.protocol.AssistRaisePayload
import com.zhijing.core.generated.protocol.AssistReplyPayload
import com.zhijing.core.generated.protocol.AssistSignalPayload
import com.zhijing.core.generated.protocol.DeviceMessageType
import com.zhijing.core.protocol.DeviceProtocol
import kotlinx.serialization.json.JsonObject

/**
 * 求助消息与网关之间的编解码：上行 assist.raise，下行 assist.ack / assist.reply 交给 [AssistCenter]；
 * assist.signal（通话信令）本阶段只解析后交给 [onSignal] 占位，通话阶段接 WebRTC。
 */
object AssistWire {
    /** 把「只在在线时发」的网关发送函数包成 [AssistLink] */
    fun link(sendLive: (DeviceMessageType, JsonObject) -> Boolean): AssistLink = AssistLink { p ->
        sendLive(DeviceMessageType.ASSIST_RAISE, DeviceProtocol.payload(p))
    }

    /** 下行分发；解析不了的消息丢弃（返回 false），不影响长连接 */
    fun dispatch(
        center: AssistCenter,
        type: DeviceMessageType,
        payload: JsonObject,
        onSignal: (AssistSignalPayload) -> Unit = {},
    ): Boolean = runCatching {
        when (type) {
            DeviceMessageType.ASSIST_ACK -> center.onAck(DeviceProtocol.json.decodeFromJsonElement(AssistAckPayload.serializer(), payload))
            DeviceMessageType.ASSIST_REPLY -> center.onReply(DeviceProtocol.json.decodeFromJsonElement(AssistReplyPayload.serializer(), payload))
            DeviceMessageType.ASSIST_SIGNAL -> onSignal(DeviceProtocol.json.decodeFromJsonElement(AssistSignalPayload.serializer(), payload))
            else -> return false
        }
        true
    }.getOrDefault(false)

    fun encodeRaise(p: AssistRaisePayload): JsonObject = DeviceProtocol.payload(p)
}
