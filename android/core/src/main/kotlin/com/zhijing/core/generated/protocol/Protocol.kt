// 由 @zhijing/contract 的 device.* 生成（在 web/ 下运行 pnpm gen），勿手改。
@file:Suppress("unused")

package com.zhijing.core.generated.protocol

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/** 用激活码激活 */
@Serializable
data class DeviceActivateRequest(
    /** UUIDv7 标识 */
    val registrationId: String,
    val pollToken: String,
    /** 允许带空格与连字符，大小写不敏感 */
    val activationCode: String,
)

/** 激活结果 */
@Serializable
data class DeviceActivation(
    /** UUIDv7 标识 */
    val deviceId: String,
    /** UUIDv7 标识 */
    val credentialId: String,
    /** UUIDv7 标识 */
    val tenantId: String,
    /** UUIDv7 标识 */
    val projectId: String,
    val projectName: String,
    /** UUIDv7 标识 */
    val slotId: String,
    val slotName: String,
    /** 设备网关 WebSocket 地址；为 null 时用 api 同域 /v1/device/connect */
    val gatewayUrl: String? = null,
)

/** 在线续期令牌 */
@Serializable
data class DeviceAuthRefresh(
    val token: String,
)

/** 指令回执 */
@Serializable
data class DeviceCommandAck(
    /** UUIDv7 标识 */
    val commandId: String,
    val phase: DeviceCommandPhase,
    val error: DeviceErrorInfo? = null,
    val result: JsonObject? = null,
)

/** 指令种类 */
@Serializable
enum class DeviceCommandKind {
    @SerialName("reboot")
    REBOOT,
    @SerialName("screenshot")
    SCREENSHOT,
    @SerialName("setVolume")
    SET_VOLUME,
    @SerialName("setBrightness")
    SET_BRIGHTNESS,
    @SerialName("setPowerSchedule")
    SET_POWER_SCHEDULE,
    @SerialName("refreshContent")
    REFRESH_CONTENT,
    @SerialName("updateContent")
    UPDATE_CONTENT,
    @SerialName("screenOff")
    SCREEN_OFF,
    @SerialName("screenOn")
    SCREEN_ON,
    @SerialName("rotateCredentials")
    ROTATE_CREDENTIALS,
}

/** 指令 */
@Serializable
data class DeviceCommandPayload(
    /** UUIDv7 标识 */
    val commandId: String,
    val kind: DeviceCommandKind,
    val params: JsonObject,
    /** UTC ISO 8601 时间 */
    val issuedAt: String,
    /** UTC ISO 8601 时间 */
    val expiresAt: String,
)

/** 回执阶段 */
@Serializable
enum class DeviceCommandPhase {
    @SerialName("received")
    RECEIVED,
    @SerialName("progress")
    PROGRESS,
    @SerialName("succeeded")
    SUCCEEDED,
    @SerialName("failed")
    FAILED,
    @SerialName("rejected")
    REJECTED,
}

/** 查询本机应有的内容版本 */
@Serializable
data class DeviceContentDesiredRequest(
    val accessToken: String,
    val contentHash: String? = null,
    val trigger: DeviceContentTrigger,
)

/** 本机应有的内容版本 */
@Serializable
data class DeviceContentDesiredResponse(
    val state: DeviceContentState,
    val releaseId: String? = null,
    val releaseSeq: Long? = null,
    val contentHash: String? = null,
    val rolloutId: String? = null,
    /** state = update 时为承载这次更新的 updateContent 指令 ID：网关也会推同一条指令，终端按指令 ID 去重，回执都记在这条指令上 */
    val commandId: String? = null,
    /** state = update 时为 updateContent 参数（签名下载地址按本机生成） */
    val params: JsonObject? = null,
)

/** 内容是否最新 */
@Serializable
enum class DeviceContentState {
    @SerialName("none")
    NONE,
    @SerialName("current")
    CURRENT,
    @SerialName("update")
    UPDATE,
    @SerialName("waiting")
    WAITING,
}

/** 查询期望版本的起因 */
@Serializable
enum class DeviceContentTrigger {
    @SerialName("command")
    COMMAND,
    @SerialName("boot")
    BOOT,
    @SerialName("reconnect")
    RECONNECT,
}

/** 长连接消息信封 */
@Serializable
data class DeviceEnvelope(
    /** 协议版本，当前为 1 */
    val v: Long,
    /** 消息 ID（UUIDv7），接收方据此去重 */
    val id: String,
    val `type`: DeviceMessageType,
    /** UTC ISO 8601 时间 */
    val ts: String,
    val payload: JsonObject,
)

/** 错误 */
@Serializable
data class DeviceErrorInfo(
    val code: String,
    val message: String,
)

/** 网关错误 */
@Serializable
data class DeviceErrorPayload(
    val code: String,
    val message: String,
    val closeCode: Long? = null,
)

/** 终端事件种类 */
@Serializable
enum class DeviceEventKind {
    @SerialName("log")
    LOG,
    @SerialName("crash")
    CRASH,
    @SerialName("peripheral")
    PERIPHERAL,
    @SerialName("offlineSummary")
    OFFLINE_SUMMARY,
    @SerialName("usageBatch")
    USAGE_BATCH,
}

/** 终端事件 */
@Serializable
data class DeviceEventPayload(
    val kind: DeviceEventKind,
    val level: DeviceEventPayloadLevel,
    val message: String,
    val data: JsonObject? = null,
)

@Serializable
enum class DeviceEventPayloadLevel {
    @SerialName("info")
    INFO,
    @SerialName("warn")
    WARN,
    @SerialName("error")
    ERROR,
}

/** 硬件信息 */
@Serializable
data class DeviceHardware(
    /** 硬件指纹：序列号、ANDROID_ID、主网卡 MAC 拼接后的 SHA-256（小写十六进制） */
    val fingerprint: String,
    /** 型号（Build.MODEL） */
    val model: String,
    val manufacturer: String? = null,
    val serialNumber: String? = null,
    val macAddress: String? = null,
    /** 系统版本与主板，如 Android 11 / RK3568 */
    val osVersion: String,
    val appVersion: String,
    val screen: DeviceScreen,
)

/** 心跳 */
@Serializable
data class DeviceHeartbeatPayload(
    val seq: Long,
    val uptimeSeconds: Long,
    val network: DeviceNetwork,
    val storageTotalMb: Long? = null,
    val storageFreeMb: Long? = null,
    val memoryTotalMb: Long? = null,
    val memoryFreeMb: Long? = null,
    val cpuPercent: Double? = null,
    val temperatureC: Double? = null,
    val volume: Long? = null,
    val brightness: Long? = null,
    val screenOn: Boolean? = null,
    val appVersion: String,
    val contentVersion: String? = null,
    /** 终端时间减服务器时间（毫秒），按 hello.serverTime 估算 */
    val clockSkewMs: Long? = null,
)

/** 连接建立 */
@Serializable
data class DeviceHello(
    val sessionId: String,
    /** UTC ISO 8601 时间 */
    val serverTime: String,
    val heartbeatSeconds: Long,
    /** UTC ISO 8601 时间 */
    val tokenExpiresAt: String,
)

/** 消息类型 */
@Serializable
enum class DeviceMessageType {
    @SerialName("hello")
    HELLO,
    @SerialName("heartbeat")
    HEARTBEAT,
    @SerialName("command")
    COMMAND,
    @SerialName("command.ack")
    COMMAND_ACK,
    @SerialName("auth.refresh")
    AUTH_REFRESH,
    @SerialName("event")
    EVENT,
    @SerialName("error")
    ERROR,
}

/** 网络 */
@Serializable
data class DeviceNetwork(
    val `type`: DeviceNetworkType,
    /** 信号强度 0–100 */
    val signal: Long? = null,
    val ip: String? = null,
)

/** 联网方式 */
@Serializable
enum class DeviceNetworkType {
    @SerialName("ethernet")
    ETHERNET,
    @SerialName("wifi")
    WIFI,
    @SerialName("cellular")
    CELLULAR,
    @SerialName("unknown")
    UNKNOWN,
}

/** 离线期心跳样本 */
@Serializable
data class DeviceOfflineSample(
    /** 终端记录这条样本的时间（终端时钟） */
    val at: String,
    val heartbeat: DeviceHeartbeatPayload,
)

/** 离线心跳补报 */
@Serializable
data class DeviceOfflineSummary(
    /** 与服务器失联的开始时间（终端时钟） */
    val offlineFrom: String,
    /** 重连成功的时间（终端时钟） */
    val offlineTo: String,
    val samples: List<DeviceOfflineSample>,
    /** 超出上限被终端丢弃的样本数（从最旧的丢） */
    val dropped: Long,
    /** 离线期间重启次数；不知道为 null */
    val reboots: Long? = null,
)

/** 轮询激活状态 */
@Serializable
data class DevicePollRequest(
    /** UUIDv7 标识 */
    val registrationId: String,
    val pollToken: String,
    val waitSeconds: Long,
)

/** 激活状态 */
@Serializable
data class DevicePollResponse(
    /** pending 等待认领；activated 已激活；expired 设备码过期（重新注册换码）；superseded 被同一终端的新注册取代 */
    val state: DevicePollResponseState,
    val activation: DeviceActivation? = null,
)

/** pending 等待认领；activated 已激活；expired 设备码过期（重新注册换码）；superseded 被同一终端的新注册取代 */
@Serializable
enum class DevicePollResponseState {
    @SerialName("pending")
    PENDING,
    @SerialName("activated")
    ACTIVATED,
    @SerialName("expired")
    EXPIRED,
    @SerialName("superseded")
    SUPERSEDED,
}

/** 设备公钥 */
@Serializable
data class DevicePublicKey(
    /** ECDSA P-256 + SHA-256 */
    val algorithm: DevicePublicKeyAlgorithm,
    /** 公钥 SubjectPublicKeyInfo（DER）的 base64 */
    val spki: String,
)

/** ECDSA P-256 + SHA-256 */
@Serializable
enum class DevicePublicKeyAlgorithm {
    @SerialName("ES256")
    ES256,
}

/** 终端注册 */
@Serializable
data class DeviceRegisterRequest(
    val hardware: DeviceHardware,
    val publicKey: DevicePublicKey,
)

/** 注册结果 */
@Serializable
data class DeviceRegisterResponse(
    /** UUIDv7 标识 */
    val registrationId: String,
    /** 只给这台终端的轮询凭证（只返回这一次，终端本地保存） */
    val pollToken: String,
    /** 8 位设备码，显示在屏幕上 */
    val deviceCode: String,
    /** UTC ISO 8601 时间 */
    val expiresAt: String,
    /** 二维码内容：后台认领页，未配置后台地址时为 null */
    val claimUrl: String? = null,
    /** 建议的长轮询等待秒数 */
    val pollWaitSeconds: Long,
)

/** 轮换设备凭据 */
@Serializable
data class DeviceRotateRequest(
    /** UUIDv7 标识 */
    val deviceId: String,
    /** 当前（旧）凭据 ID */
    val credentialId: String,
    /** 终端当前 UTC 时间，与服务器偏差不得超过 300 秒 */
    val timestamp: String,
    /** 一次性随机串，10 分钟内不得重复 */
    val nonce: String,
    val newPublicKey: DevicePublicKey,
    /** 旧私钥对轮换签名原文的 ES256 签名（DER）的 base64 */
    val signature: String,
    /** 新私钥对同一原文的签名（证明持有新私钥） */
    val newSignature: String,
)

/** 新凭据 */
@Serializable
data class DeviceRotateResponse(
    /** 新凭据 ID；旧凭据已吊销 */
    val credentialId: String,
    /** UTC ISO 8601 时间 */
    val rotatedAt: String,
    /** UTC ISO 8601 时间 */
    val serverTime: String,
)

/** 屏幕规格 */
@Serializable
data class DeviceScreen(
    val widthPx: Long,
    val heightPx: Long,
    val densityDpi: Long? = null,
    val diagonalInches: Double? = null,
)

/** 换访问令牌 */
@Serializable
data class DeviceTokenRequest(
    /** UUIDv7 标识 */
    val deviceId: String,
    /** UUIDv7 标识 */
    val credentialId: String,
    /** 终端当前 UTC 时间，与服务器偏差不得超过 300 秒 */
    val timestamp: String,
    /** 一次性随机串，10 分钟内不得重复 */
    val nonce: String,
    /** 对签名原文的 ES256 签名（DER）的 base64 */
    val signature: String,
)

/** 访问令牌 */
@Serializable
data class DeviceTokenResponse(
    val accessToken: String,
    /** UTC ISO 8601 时间 */
    val expiresAt: String,
    val gatewayUrl: String? = null,
    /** UTC ISO 8601 时间 */
    val serverTime: String,
)

/** 终端互动事件批量上报 */
@Serializable
data class DeviceUsageBatch(
    val events: List<DeviceUsageEvent>,
)

/** 终端互动事件 */
@Serializable
data class DeviceUsageEvent(
    /** 事件 ID（UUIDv7），服务端据此去重，重发不重复计数 */
    val id: String,
    val `type`: DeviceUsageEventType,
    /** 会话 ID（UUIDv7，终端在会话开始时生成） */
    val sessionId: String,
    /** 事件发生时终端的界面语言 */
    val lang: String,
    /** 终端当前内容包的发布序号；尚无内容包时为 null */
    val releaseSeq: Long? = null,
    /** 事件发生时间（UTC，终端时钟） */
    val occurredAt: String,
    /** 对象 ID：poi.opened / narration.played / route.generated 为点位 ID，notice.opened 为公告 ID，其余为 null */
    val objectId: String? = null,
    /** 仅 session.ended：本次会话时长（毫秒） */
    val durationMs: Long? = null,
    /** 仅 narration.played：是否听完（播到结尾为 true，中途停为 false） */
    val completed: Boolean? = null,
    /** 仅 language.changed：切换到的新语言（切换前语言记在本条 lang） */
    val toLang: String? = null,
)

/** 互动事件种类（数据统计） */
@Serializable
enum class DeviceUsageEventType {
    @SerialName("session.started")
    SESSION_STARTED,
    @SerialName("session.ended")
    SESSION_ENDED,
    @SerialName("poi.opened")
    POI_OPENED,
    @SerialName("narration.played")
    NARRATION_PLAYED,
    @SerialName("route.generated")
    ROUTE_GENERATED,
    @SerialName("language.changed")
    LANGUAGE_CHANGED,
    @SerialName("qr.handoff")
    QR_HANDOFF,
    @SerialName("notice.opened")
    NOTICE_OPENED,
    @SerialName("assist.requested")
    ASSIST_REQUESTED,
}

/** 开关机规则 */
@Serializable
data class PowerScheduleRule(
    /** ISO 星期：1 周一 … 7 周日 */
    val days: List<Long>,
    /** 开机时间 HH:mm（项目时区） */
    val on: String,
    /** 关机时间 HH:mm（项目时区） */
    val off: String,
)

/** 重启 */
@Serializable
class RebootParams

/** 截屏 */
@Serializable
data class ScreenshotParams(
    val maxWidth: Long,
    /** 截图上传地址（PUT，签名限时）；为 null 时随回执 result 内联小图 */
    val uploadUrl: String? = null,
)

/** 调亮度 */
@Serializable
data class SetBrightnessParams(
    val level: Long,
)

/** 定时开关机 */
@Serializable
data class SetPowerScheduleParams(
    val timezone: String,
    /** 空数组表示取消定时开关机 */
    val rules: List<PowerScheduleRule>,
)

/** 调音量 */
@Serializable
data class SetVolumeParams(
    val level: Long,
)
