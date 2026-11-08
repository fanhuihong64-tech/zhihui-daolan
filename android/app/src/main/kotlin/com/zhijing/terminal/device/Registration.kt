package com.zhijing.terminal.device

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.provider.Settings
import com.zhijing.core.device.DeviceSigner
import com.zhijing.core.generated.protocol.DeviceCapabilities
import com.zhijing.core.generated.protocol.DevicePublicKey
import com.zhijing.core.generated.protocol.DevicePublicKeyAlgorithm
import com.zhijing.core.generated.protocol.DeviceRegisterRequest
import com.zhijing.core.generated.protocol.DeviceScreen
import com.zhijing.hal.ScreenInfoProvider
import com.zhijing.terminal.BuildConfig
import com.zhijing.terminal.kiosk.KioskPolicy
import java.security.MessageDigest
import java.util.Base64
import com.zhijing.core.generated.protocol.DeviceHardware as ProtocolHardware

/**
 * 注册请求：硬件信息 + 设备公钥。指纹 = SHA-256(序列号 | ANDROID_ID | 主网卡 MAC)（docs/M1-实施计划.md §3.2）。
 * 序列号与 MAC 在 Android 10+ 只有 Device Owner 读得到；读不到时为空，指纹退化为 ANDROID_ID（同一签名下重装不变）。
 */
class RegistrationBuilder(
    private val context: Context,
    private val signer: DeviceSigner,
    private val screen: ScreenInfoProvider,
    private val capabilities: () -> DeviceCapabilities? = { null },
) {
    fun build(): DeviceRegisterRequest {
        val serial = serial()
        val mac = mac()
        val androidId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID).orEmpty()
        val fingerprint = sha256Hex("${serial.orEmpty()}|$androidId|${mac.orEmpty()}")
        val s = screen.current()
        val board = Build.HARDWARE.orEmpty().ifBlank { Build.BOARD.orEmpty() }
        return DeviceRegisterRequest(
            hardware = ProtocolHardware(
                fingerprint = fingerprint,
                model = Build.MODEL.orEmpty().ifBlank { "unknown" },
                manufacturer = Build.MANUFACTURER?.takeIf { it.isNotBlank() },
                serialNumber = serial,
                macAddress = mac,
                osVersion = "Android ${Build.VERSION.RELEASE}" + if (board.isNotBlank()) " / $board" else "",
                appVersion = BuildConfig.VERSION_NAME,
                screen = DeviceScreen(
                    widthPx = s.widthPx.toLong(),
                    heightPx = s.heightPx.toLong(),
                    densityDpi = s.densityDpi.toLong(),
                    diagonalInches = s.reportedDiagonalInches?.toDouble(),
                ),
                capabilities = capabilities(),
            ),
            publicKey = DevicePublicKey(DevicePublicKeyAlgorithm.ES256, Base64.getEncoder().encodeToString(signer.publicKeySpki())),
        )
    }

    @SuppressLint("HardwareIds", "MissingPermission")
    private fun serial(): String? = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !KioskPolicy.isDeviceOwner(context)) null else Build.getSerial()
    }.getOrNull()?.takeIf { it.isNotBlank() && it != Build.UNKNOWN }

    private fun mac(): String? = runCatching {
        if (KioskPolicy.isDeviceOwner(context)) KioskPolicy.dpm(context).getWifiMacAddress(KioskPolicy.admin(context)) else null
    }.getOrNull()?.takeIf { it.isNotBlank() && it != "02:00:00:00:00:00" }

    private fun sha256Hex(value: String): String =
        MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it.toInt() and 0xFF) }
}
