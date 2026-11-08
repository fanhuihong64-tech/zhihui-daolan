package com.zhijing.terminal.assist

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.usb.UsbManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import com.zhijing.core.assist.AudioPort
import com.zhijing.core.assist.BoardProps
import com.zhijing.core.assist.CameraFacing
import com.zhijing.core.assist.CapabilityObservation
import com.zhijing.core.assist.DescriptorOnlyUvc
import com.zhijing.core.assist.UsbObservation
import com.zhijing.core.assist.UvcBackend

/**
 * 平台观测：只枚举，不打开任何设备，不需要摄像头 / 录音 / USB 权限（隐私：本阶段不开摄像头）。
 * - 摄像头：Camera2 id 与 LENS_FACING（EXTERNAL = 系统认出的 USB 摄像头）；
 * - USB：UsbManager.deviceList 的接口类（0x0E 视频 = UVC，0x01 音频 = USB 声卡）；
 * - 音频：AudioManager.getDevices 的输入 / 输出类型；
 * - 板卡：Build.SOC_MODEL（12+）、ro.board.platform、Build.HARDWARE / BOARD / PRODUCT / MODEL。
 * 每一项单独 try：某个系统服务异常只让那一项为空，不影响其余。
 */
class AndroidCapabilityProbe(
    private val context: Context,
    private val uvc: UvcBackend = DescriptorOnlyUvc,
) {
    fun observe(): CapabilityObservation {
        val usb = usbDevices()
        return CapabilityObservation(
            cameras = cameras(),
            usb = usb,
            inputs = audio(AudioManager.GET_DEVICES_INPUTS, ::inputPort),
            outputs = audio(AudioManager.GET_DEVICES_OUTPUTS, ::outputPort),
            board = boardProps(),
            uvcConfirmed = runCatching { uvc.usable(usb.filter { it.isVideo }) }.getOrNull(),
        )
    }

    private fun cameras(): List<CameraFacing> = runCatching {
        val cm = context.getSystemService(CameraManager::class.java) ?: return emptyList()
        cm.cameraIdList.mapNotNull { id ->
            when (runCatching { cm.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) }.getOrNull()) {
                CameraCharacteristics.LENS_FACING_FRONT -> CameraFacing.FRONT
                CameraCharacteristics.LENS_FACING_BACK -> CameraFacing.BACK
                CameraCharacteristics.LENS_FACING_EXTERNAL -> CameraFacing.EXTERNAL
                else -> null
            }
        }
    }.getOrDefault(emptyList())

    private fun usbDevices(): List<UsbObservation> = runCatching {
        val um = context.getSystemService(UsbManager::class.java) ?: return emptyList()
        um.deviceList.values.map { d ->
            val classes = buildSet {
                if (d.deviceClass != 0) add(d.deviceClass)
                for (i in 0 until d.interfaceCount) add(d.getInterface(i).interfaceClass)
            }
            UsbObservation(d.vendorId, d.productId, classes)
        }
    }.getOrDefault(emptyList())

    private fun audio(flag: Int, map: (Int) -> AudioPort?): List<AudioPort> = runCatching {
        val am = context.getSystemService(AudioManager::class.java) ?: return emptyList()
        am.getDevices(flag).mapNotNull { map(it.type) }
    }.getOrDefault(emptyList())

    private fun inputPort(type: Int): AudioPort? = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_MIC -> AudioPort.BUILTIN_MIC
        AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_ACCESSORY -> AudioPort.USB_MIC
        AudioDeviceInfo.TYPE_WIRED_HEADSET -> AudioPort.WIRED_HEADSET_MIC
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET -> AudioPort.BLUETOOTH_MIC
        else -> null
    }

    private fun outputPort(type: Int): AudioPort? = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER_SAFE -> AudioPort.BUILTIN_SPEAKER
        AudioDeviceInfo.TYPE_HDMI, AudioDeviceInfo.TYPE_HDMI_ARC, AudioDeviceInfo.TYPE_HDMI_EARC -> AudioPort.HDMI_OUT
        AudioDeviceInfo.TYPE_LINE_ANALOG, AudioDeviceInfo.TYPE_LINE_DIGITAL, AudioDeviceInfo.TYPE_AUX_LINE -> AudioPort.LINE_OUT
        AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_ACCESSORY -> AudioPort.USB_OUT
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET -> AudioPort.WIRED_HEADPHONES
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_SPEAKER, AudioDeviceInfo.TYPE_BLE_HEADSET -> AudioPort.BLUETOOTH_OUT
        else -> null
    }

    private fun boardProps(): BoardProps = BoardProps(
        hardware = Build.HARDWARE?.takeIf { it.isNotBlank() },
        board = Build.BOARD?.takeIf { it.isNotBlank() },
        socModel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Build.SOC_MODEL.takeIf { it.isNotBlank() && it != Build.UNKNOWN } else null,
        socManufacturer = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Build.SOC_MANUFACTURER.takeIf { it.isNotBlank() && it != Build.UNKNOWN } else null,
        platform = systemProperty("ro.board.platform"),
        product = Build.PRODUCT?.takeIf { it.isNotBlank() },
        model = Build.MODEL?.takeIf { it.isNotBlank() },
    )

    /** android.os.SystemProperties 是隐藏 API，反射读；读不到为 null */
    @SuppressLint("PrivateApi")
    private fun systemProperty(key: String): String? = runCatching {
        val c = Class.forName("android.os.SystemProperties")
        (c.getMethod("get", String::class.java).invoke(null, key) as? String)?.takeIf { it.isNotBlank() }
    }.getOrNull()
}
