package com.zhijing.core.protocol

import com.zhijing.core.generated.protocol.DeviceEnvelope
import com.zhijing.core.generated.protocol.DeviceMessageType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import java.security.SecureRandom
import java.time.Instant
import java.time.OffsetDateTime
import kotlin.random.Random
import kotlin.random.asKotlinRandom

/**
 * 设备协议的公共部分（docs/历史/M1-实施计划.md §3）。消息类型全部来自生成物 `generated/protocol`，这里只放编解码与常量。
 */
object DeviceProtocol {
    const val VERSION = 1L

    /** 契约里可空字段一律 `nullable()`（必须出现、可为 null），所以编码时写出默认值与 null。 */
    val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        explicitNulls = true
    }

    /** 换令牌签名原文的前缀（与 @zhijing/contract 的 DEVICE_TOKEN_SIGNING_PREFIX 一致） */
    const val TOKEN_SIGNING_PREFIX = "zhijing-device-token"

    /** 设备码与激活码的字母表：去掉 0 / O / 1 / I，共 32 个字符 */
    const val CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"

    /** 签名原文：`zhijing-device-token\n设备ID\n凭据ID\n时间戳\nnonce`，UTF-8 */
    fun tokenSigningInput(deviceId: String, credentialId: String, timestamp: String, nonce: String): String =
        listOf(TOKEN_SIGNING_PREFIX, deviceId, credentialId, timestamp, nonce).joinToString("\n")

    /** 凭据轮换签名原文的前缀（与 @zhijing/contract 的 DEVICE_ROTATE_SIGNING_PREFIX 一致，与换令牌分开，签名不能互相挪用） */
    const val ROTATE_SIGNING_PREFIX = "zhijing-device-rotate"

    /** 终端定期轮换凭据的周期（天），与 DEVICE_CREDENTIAL_ROTATE_DAYS 一致 */
    const val CREDENTIAL_ROTATE_DAYS = 30L

    /** 离线补报单次最多带的样本数，与 DEVICE_OFFLINE_SAMPLES_MAX 一致 */
    const val OFFLINE_SAMPLES_MAX = 288

    /**
     * 轮换签名原文：`zhijing-device-rotate\n设备ID\n旧凭据ID\n时间戳\nnonce\nES256\n新公钥 SPKI base64`，UTF-8。
     * 旧私钥与新私钥各签一次同一原文。
     */
    fun rotateSigningInput(
        deviceId: String,
        credentialId: String,
        timestamp: String,
        nonce: String,
        algorithm: String,
        spki: String,
    ): String = listOf(ROTATE_SIGNING_PREFIX, deviceId, credentialId, timestamp, nonce, algorithm, spki).joinToString("\n")

    fun iso(epochMs: Long): String = Instant.ofEpochMilli(epochMs).toString()

    /** 兼容 `2026-11-08T04:10:00Z`、带毫秒与 `+00:00` 偏移的写法 */
    fun parseIso(value: String): Long =
        runCatching { Instant.parse(value).toEpochMilli() }
            .getOrElse { OffsetDateTime.parse(value).toInstant().toEpochMilli() }

    inline fun <reified T> payload(value: T): JsonObject = json.encodeToJsonElement(value).jsonObject

    fun envelope(type: DeviceMessageType, payload: JsonObject, nowMs: Long): DeviceEnvelope =
        DeviceEnvelope(v = VERSION, id = Uuid7.next(nowMs), type = type, ts = iso(nowMs), payload = payload)

    fun encode(envelope: DeviceEnvelope): String = json.encodeToString(DeviceEnvelope.serializer(), envelope)
}

/** UUIDv7（RFC 9562）：前 48 位毫秒时间戳，信封与回执 ID 用它，便于服务端按时间排序。 */
object Uuid7 {
    private val secure: Random = SecureRandom().asKotlinRandom()

    fun next(nowMs: Long = System.currentTimeMillis(), random: Random = secure): String {
        val b = random.nextBytes(16)
        for (i in 0 until 6) b[i] = (nowMs ushr (8 * (5 - i))).toByte()
        b[6] = ((b[6].toInt() and 0x0F) or 0x70).toByte()
        b[8] = ((b[8].toInt() and 0x3F) or 0x80).toByte()
        val hex = b.joinToString("") { "%02x".format(it.toInt() and 0xFF) }
        return "${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}"
    }
}
