package com.zhijing.core.assist

import com.zhijing.core.generated.protocol.AssistTier
import com.zhijing.core.generated.protocol.DeviceBoard
import com.zhijing.core.generated.protocol.DeviceCameraKind
import com.zhijing.core.generated.protocol.DeviceCapabilities
import com.zhijing.core.generated.protocol.DeviceMicrophoneKind
import com.zhijing.core.protocol.DeviceProtocol

/**
 * 终端设备能力自检（docs 现场求助 §一）。平台层（:app）只负责把系统看到的东西原样交上来（[CapabilityObservation]），
 * 怎么归类、怎么定档在这里，纯 Kotlin，单测用假观测。
 *
 * 本阶段只「看」不「开」：摄像头只枚举 Camera2 id 与 USB 描述符，不打开、不出画面（隐私：只在通话中开）。
 */
enum class CameraFacing { FRONT, BACK, EXTERNAL }

/** 系统里的一路音频输入 / 输出（AudioManager.getDevices 的类型归并后） */
enum class AudioPort {
    BUILTIN_MIC,
    USB_MIC,
    WIRED_HEADSET_MIC,
    BLUETOOTH_MIC,
    BUILTIN_SPEAKER,
    HDMI_OUT,
    LINE_OUT,
    USB_OUT,
    WIRED_HEADPHONES,
    BLUETOOTH_OUT,
    OTHER_OUT,
}

/** 一个 USB 设备的接口类（只看描述符，不申请权限）：0x0E 视频（UVC），0x01 音频（USB 声卡） */
data class UsbObservation(val vendorId: Int, val productId: Int, val interfaceClasses: Set<Int>) {
    val isVideo get() = USB_CLASS_VIDEO in interfaceClasses
    val isAudio get() = USB_CLASS_AUDIO in interfaceClasses

    companion object {
        const val USB_CLASS_AUDIO = 0x01
        const val USB_CLASS_VIDEO = 0x0E
    }
}

/** 板卡识别要用的系统属性（Build.HARDWARE / BOARD / SOC_MODEL / ro.board.platform 等），读不到为 null */
data class BoardProps(
    val hardware: String? = null,
    val board: String? = null,
    val socModel: String? = null,
    val socManufacturer: String? = null,
    val platform: String? = null,
    val product: String? = null,
    val model: String? = null,
)

data class CapabilityObservation(
    /** Camera2 能列出的摄像头（含系统认出的 USB 摄像头，即 LENS_FACING_EXTERNAL） */
    val cameras: List<CameraFacing> = emptyList(),
    val usb: List<UsbObservation> = emptyList(),
    val inputs: List<AudioPort> = emptyList(),
    val outputs: List<AudioPort> = emptyList(),
    val board: BoardProps = BoardProps(),
    /** 系统不认的 UVC 摄像头由可插拔的 UVC 后端确认可用（[UvcBackend]）；没有后端时按描述符计数 */
    val uvcConfirmed: Int? = null,
)

/**
 * UVC 兼容后端（可插拔）：系统 Camera2 不认外接 USB 摄像头时，由它确认能不能出流。
 * 选型 AndroidUSBCamera（Apache-2.0），通话阶段接入；本阶段只按 USB 描述符计数，不打开设备。
 */
interface UvcBackend {
    /** 后端名（报告用） */
    val name: String

    /** 这些 USB 视频设备里后端能用的个数；不申请权限、不打开设备时返回 null（只按描述符算） */
    fun usable(devices: List<UsbObservation>): Int?
}

/** 默认：只按 USB 描述符（接口类 0x0E）计数 */
object DescriptorOnlyUvc : UvcBackend {
    override val name = "descriptor"
    override fun usable(devices: List<UsbObservation>): Int? = null
}

object CapabilityDetector {
    /**
     * 观测 → 设备能力。
     * - 摄像头：内置（前 / 后）> 外接（Camera2 EXTERNAL）> UVC（系统不认、只在 USB 描述符里看到的视频设备）。
     *   个数 = Camera2 个数 + 没被 Camera2 认领的 USB 视频设备（USB 视频设备数减去 EXTERNAL 个数，不重复算）。
     * - 麦克风：插了 USB 声卡就报 usb（外接的是装机时特意配的，比板载咪头可靠；不少开发板没接咪头也会枚举出板载输入），
     *   否则有板载 / 耳麦输入报 builtin，都没有报 none。
     * - 扬声器：任一可用输出（板载喇叭、HDMI、线路、USB、耳机、蓝牙）即可。
     */
    fun detect(o: CapabilityObservation, nowMs: Long): DeviceCapabilities {
        val builtin = o.cameras.count { it != CameraFacing.EXTERNAL }
        val external = o.cameras.count { it == CameraFacing.EXTERNAL }
        val usbVideo = o.usb.count { it.isVideo }
        val unclaimed = (usbVideo - external).coerceAtLeast(0)
        val uvc = o.uvcConfirmed?.coerceIn(0, unclaimed) ?: unclaimed
        val camera = when {
            builtin > 0 -> DeviceCameraKind.BUILTIN
            external > 0 -> DeviceCameraKind.EXTERNAL
            uvc > 0 -> DeviceCameraKind.UVC
            else -> DeviceCameraKind.NONE
        }
        val usbMic = AudioPort.USB_MIC in o.inputs
        val microphone = when {
            usbMic -> DeviceMicrophoneKind.USB
            o.inputs.any { it == AudioPort.BUILTIN_MIC || it == AudioPort.WIRED_HEADSET_MIC || it == AudioPort.BLUETOOTH_MIC } ->
                DeviceMicrophoneKind.BUILTIN
            else -> DeviceMicrophoneKind.NONE
        }
        val speaker = o.outputs.isNotEmpty()
        val board = BoardCatalog.identify(o.board)
        return DeviceCapabilities(
            camera = camera,
            cameraCount = (builtin + external + uvc).toLong(),
            microphone = microphone,
            speaker = speaker,
            board = board,
            tier = assistTierFor(camera, microphone, speaker),
            detectedAt = DeviceProtocol.iso(nowMs),
        )
    }

    /** 与 @zhijing/contract assistTierFor 同规则：摄像头 + 麦克风 + 扬声器 → 视频；麦克风 + 扬声器 → 语音；否则文字 */
    fun assistTierFor(camera: DeviceCameraKind, microphone: DeviceMicrophoneKind, speaker: Boolean): AssistTier {
        val audio = microphone != DeviceMicrophoneKind.NONE && speaker
        return when {
            audio && camera != DeviceCameraKind.NONE -> AssistTier.VIDEO
            audio -> AssistTier.VOICE
            else -> AssistTier.TEXT
        }
    }

    /** 两次检测是否有实质变化（检测时间不算），变了才需要立刻上报 */
    fun changed(a: DeviceCapabilities?, b: DeviceCapabilities): Boolean =
        a == null || a.copy(detectedAt = b.detectedAt) != b

    /** 没有任何观测（检测失败）时的保底：只能文字，板卡未知 */
    fun unknown(nowMs: Long): DeviceCapabilities = DeviceCapabilities(
        camera = DeviceCameraKind.NONE,
        cameraCount = 0,
        microphone = DeviceMicrophoneKind.NONE,
        speaker = false,
        board = DeviceBoard(notes = emptyList()),
        tier = AssistTier.TEXT,
        detectedAt = DeviceProtocol.iso(nowMs),
    )
}

/** 网络状况（求助那一刻） */
enum class NetQuality { GOOD, WEAK, OFFLINE }

/**
 * 求助档位降级：视频 → 语音 → 文字 → 仅报警。
 * 设备能力给出上限；断网一律「仅报警」（本地排队、屏上显示救援电话）；弱网视频降为语音。
 */
object AssistTiers {
    private val LADDER = listOf(AssistTier.VIDEO, AssistTier.VOICE, AssistTier.TEXT, AssistTier.ALARM)

    fun effective(capability: AssistTier?, net: NetQuality): AssistTier {
        val cap = capability ?: AssistTier.TEXT
        return when (net) {
            NetQuality.OFFLINE -> AssistTier.ALARM
            NetQuality.WEAK -> if (cap == AssistTier.VIDEO) AssistTier.VOICE else cap
            NetQuality.GOOD -> cap
        }
    }

    /** 往下降一档（通话建不起来时用）；仅报警已是最低 */
    fun lower(tier: AssistTier): AssistTier = LADDER[(LADDER.indexOf(tier) + 1).coerceAtMost(LADDER.lastIndex)]
}
