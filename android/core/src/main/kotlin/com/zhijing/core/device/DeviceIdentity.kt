package com.zhijing.core.device

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.security.SecureRandom
import java.util.UUID
import kotlin.random.Random
import kotlin.random.asKotlinRandom

/**
 * 终端身份：设备 ID（UUID，终身不变，换机不换配置靠后台把配置挂到新设备 ID）与 8 位设备码（给人看、给后台输入）。
 */
data class DeviceIdentity(val deviceId: String, val deviceCode: String) {
    /** 「ABCD EFGH」分两组显示 */
    val groupedCode: String get() = deviceCode.chunked(4).joinToString(" ")
}

/** 8 位设备码生成器：去掉易混的 0 / O / 1 / I，32 个字符，每位 5 bit，共 40 bit。 */
class DeviceCodeGenerator(private val random: Random = SecureRandom().asKotlinRandom()) {
    fun next(): String = buildString(LENGTH) {
        repeat(LENGTH) { append(ALPHABET[random.nextInt(ALPHABET.length)]) }
    }

    companion object {
        const val LENGTH = 8
        const val ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"

        fun isValid(code: String): Boolean = code.length == LENGTH && code.all { it in ALPHABET }
    }
}

/** 首次读取时生成并持久化；之后每次（包括重启、升级）都读回同一份。 */
class DeviceIdentityRepository(
    private val store: DataStore<Preferences>,
    private val generator: DeviceCodeGenerator = DeviceCodeGenerator(),
    private val newDeviceId: () -> String = { UUID.randomUUID().toString() },
) {
    private val mutex = Mutex()

    suspend fun getOrCreate(): DeviceIdentity = mutex.withLock {
        read() ?: run {
            store.edit { prefs ->
                // edit 内再判断一次，防止别的写入者已经写过
                if (prefs[KEY_ID] == null || !DeviceCodeGenerator.isValid(prefs[KEY_CODE].orEmpty())) {
                    prefs[KEY_ID] = prefs[KEY_ID] ?: newDeviceId()
                    prefs[KEY_CODE] = generator.next()
                }
            }
            checkNotNull(read()) { "设备身份写入后读取失败" }
        }
    }

    private suspend fun read(): DeviceIdentity? {
        val prefs = store.data.first()
        val id = prefs[KEY_ID] ?: return null
        val code = prefs[KEY_CODE]?.takeIf(DeviceCodeGenerator::isValid) ?: return null
        return DeviceIdentity(id, code)
    }

    companion object {
        /** DataStore 文件名（不含扩展名） */
        const val STORE_NAME = "zj_device_identity"
        private val KEY_ID = stringPreferencesKey("device_id")
        private val KEY_CODE = stringPreferencesKey("device_code")
    }
}
