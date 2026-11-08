package com.zhijing.core.assist

import com.zhijing.core.generated.protocol.AssistTier
import com.zhijing.core.generated.protocol.DeviceCameraKind
import com.zhijing.core.generated.protocol.DeviceMicrophoneKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CapabilityDetectorTest {
    private val now = 1_762_650_000_000L
    private val uvcCam = UsbObservation(0x046d, 0x0825, setOf(UsbObservation.USB_CLASS_VIDEO, UsbObservation.USB_CLASS_AUDIO))
    private val usbSound = UsbObservation(0x0d8c, 0x0014, setOf(UsbObservation.USB_CLASS_AUDIO))
    private val rk3568 = BoardProps(hardware = "rk30board", platform = "rk3568")

    @Test
    fun builtinCameraMicSpeakerIsVideo() {
        val c = CapabilityDetector.detect(
            CapabilityObservation(
                cameras = listOf(CameraFacing.BACK, CameraFacing.FRONT),
                inputs = listOf(AudioPort.BUILTIN_MIC),
                outputs = listOf(AudioPort.BUILTIN_SPEAKER),
                board = rk3568,
            ),
            now,
        )
        assertEquals(DeviceCameraKind.BUILTIN, c.camera)
        assertEquals(2L, c.cameraCount)
        assertEquals(DeviceMicrophoneKind.BUILTIN, c.microphone)
        assertTrue(c.speaker)
        assertEquals(AssistTier.VIDEO, c.tier)
        assertEquals("rk3568", c.board.key)
        assertEquals("2025-11-09T01:00:00Z", c.detectedAt)
    }

    @Test
    fun usbCameraSystemDoesNotKnowIsUvc() {
        val c = CapabilityDetector.detect(
            CapabilityObservation(usb = listOf(uvcCam), inputs = listOf(AudioPort.USB_MIC), outputs = listOf(AudioPort.HDMI_OUT)),
            now,
        )
        assertEquals(DeviceCameraKind.UVC, c.camera)
        assertEquals(1L, c.cameraCount)
        assertEquals(DeviceMicrophoneKind.USB, c.microphone)
        assertEquals(AssistTier.VIDEO, c.tier)
    }

    @Test
    fun externalCameraIsNotCountedTwice() {
        val c = CapabilityDetector.detect(
            CapabilityObservation(cameras = listOf(CameraFacing.EXTERNAL), usb = listOf(uvcCam), inputs = listOf(AudioPort.USB_MIC), outputs = listOf(AudioPort.LINE_OUT)),
            now,
        )
        assertEquals(DeviceCameraKind.EXTERNAL, c.camera)
        assertEquals(1L, c.cameraCount)
    }

    @Test
    fun uvcBackendCanVetoUnusableDevices() {
        val c = CapabilityDetector.detect(
            CapabilityObservation(usb = listOf(uvcCam), inputs = listOf(AudioPort.USB_MIC), outputs = listOf(AudioPort.HDMI_OUT), uvcConfirmed = 0),
            now,
        )
        assertEquals(DeviceCameraKind.NONE, c.camera)
        assertEquals(AssistTier.VOICE, c.tier)
    }

    @Test
    fun usbSoundCardPreferredOverPhantomBuiltinMic() {
        val c = CapabilityDetector.detect(
            CapabilityObservation(usb = listOf(usbSound), inputs = listOf(AudioPort.BUILTIN_MIC, AudioPort.USB_MIC), outputs = listOf(AudioPort.USB_OUT)),
            now,
        )
        assertEquals(DeviceMicrophoneKind.USB, c.microphone)
        assertEquals(AssistTier.VOICE, c.tier)
    }

    @Test
    fun noMicrophoneOrNoSpeakerIsText() {
        val noMic = CapabilityDetector.detect(CapabilityObservation(cameras = listOf(CameraFacing.BACK), outputs = listOf(AudioPort.BUILTIN_SPEAKER)), now)
        assertEquals(AssistTier.TEXT, noMic.tier)
        val noSpeaker = CapabilityDetector.detect(CapabilityObservation(cameras = listOf(CameraFacing.BACK), inputs = listOf(AudioPort.BUILTIN_MIC)), now)
        assertFalse(noSpeaker.speaker)
        assertEquals(AssistTier.TEXT, noSpeaker.tier)
        val nothing = CapabilityDetector.detect(CapabilityObservation(), now)
        assertEquals(DeviceCameraKind.NONE, nothing.camera)
        assertEquals(DeviceMicrophoneKind.NONE, nothing.microphone)
        assertEquals(AssistTier.TEXT, nothing.tier)
        assertEquals(null, nothing.board.key)
    }

    @Test
    fun changedIgnoresDetectionTime() {
        val obs = CapabilityObservation(inputs = listOf(AudioPort.USB_MIC), outputs = listOf(AudioPort.HDMI_OUT))
        val a = CapabilityDetector.detect(obs, now)
        val b = CapabilityDetector.detect(obs, now + 60_000)
        assertFalse(CapabilityDetector.changed(a, b))
        assertTrue(CapabilityDetector.changed(null, b))
        val unplugged = CapabilityDetector.detect(obs.copy(inputs = emptyList()), now + 120_000)
        assertTrue(CapabilityDetector.changed(b, unplugged))
    }

    @Test
    fun degradeLadder() {
        assertEquals(AssistTier.VIDEO, AssistTiers.effective(AssistTier.VIDEO, NetQuality.GOOD))
        assertEquals(AssistTier.VOICE, AssistTiers.effective(AssistTier.VIDEO, NetQuality.WEAK))
        assertEquals(AssistTier.TEXT, AssistTiers.effective(AssistTier.TEXT, NetQuality.WEAK))
        assertEquals(AssistTier.ALARM, AssistTiers.effective(AssistTier.VIDEO, NetQuality.OFFLINE))
        assertEquals(AssistTier.TEXT, AssistTiers.effective(null, NetQuality.GOOD))
        assertEquals(AssistTier.VOICE, AssistTiers.lower(AssistTier.VIDEO))
        assertEquals(AssistTier.TEXT, AssistTiers.lower(AssistTier.VOICE))
        assertEquals(AssistTier.ALARM, AssistTiers.lower(AssistTier.TEXT))
        assertEquals(AssistTier.ALARM, AssistTiers.lower(AssistTier.ALARM))
    }
}
