package com.zhijing.terminal.device

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.PixelCopy
import androidx.core.graphics.createBitmap
import com.zhijing.core.activation.DeviceApiException
import com.zhijing.core.activation.DeviceErrorText
import com.zhijing.core.content.ContentReconciler
import com.zhijing.core.content.ContentUpdater
import com.zhijing.core.content.UpdateOutcome
import com.zhijing.core.generated.pkg.UpdateContentParams
import com.zhijing.core.generated.pkg.UpdateContentProgress
import com.zhijing.core.generated.pkg.UpdateContentResult
import com.zhijing.core.gateway.CommandExecutor
import com.zhijing.core.gateway.CommandOutcome
import com.zhijing.core.credentials.CredentialRotator
import com.zhijing.core.credentials.RotationResult
import com.zhijing.core.generated.protocol.DeviceCommandKind
import com.zhijing.core.generated.protocol.DeviceContentTrigger
import com.zhijing.core.generated.protocol.DeviceCommandPayload
import com.zhijing.core.generated.protocol.ScreenshotParams
import com.zhijing.core.generated.protocol.SetBrightnessParams
import com.zhijing.core.generated.protocol.SetPowerScheduleParams
import com.zhijing.core.generated.protocol.SetVolumeParams
import com.zhijing.core.network.ScreenshotSizing
import com.zhijing.core.network.ScreenshotUploader
import com.zhijing.core.notice.RolloutNoticeCenter
import com.zhijing.core.network.UploadResult
import com.zhijing.core.power.PowerPlans
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.hal.DisplayAudioController
import com.zhijing.hal.PowerScheduler
import com.zhijing.terminal.kiosk.KioskPolicy
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.Base64
import kotlin.coroutines.resume
import kotlin.math.roundToInt

/**
 * 远程指令的执行（docs/历史/M1-实施计划.md §3.5、§9.2）。每条指令都有回执；做不到的如实回 rejected 并说明原因。
 */
class AndroidCommandExecutor(
    private val context: Context,
    private val displayAudio: DisplayAudioController,
    private val powerScheduler: PowerScheduler,
    http: OkHttpClient,
    private val content: ContentUpdater? = null,
    private val rotator: CredentialRotator? = null,
    private val reconciler: ContentReconciler? = null,
    private val notices: RolloutNoticeCenter? = null,
) : CommandExecutor {
    private val uploader = ScreenshotUploader(http)

    override fun isLongRunning(kind: DeviceCommandKind): Boolean = kind == DeviceCommandKind.UPDATE_CONTENT

    override suspend fun execute(command: DeviceCommandPayload): CommandOutcome = execute(command) {}

    override suspend fun execute(command: DeviceCommandPayload, progress: (JsonObject) -> Unit): CommandOutcome = when (command.kind) {
        DeviceCommandKind.UPDATE_CONTENT -> params(command.params, UpdateContentParams.serializer())?.let { updateContent(it, progress) } ?: invalid()
        DeviceCommandKind.REBOOT -> reboot()
        DeviceCommandKind.SCREENSHOT -> params(command.params, ScreenshotParams.serializer())?.let { screenshot(it) } ?: invalid()
        DeviceCommandKind.SET_VOLUME -> params(command.params, SetVolumeParams.serializer())?.let { setVolume(it.level) } ?: invalid()
        DeviceCommandKind.SET_BRIGHTNESS -> params(command.params, SetBrightnessParams.serializer())?.let { setBrightness(it.level) } ?: invalid()
        DeviceCommandKind.SET_POWER_SCHEDULE -> params(command.params, SetPowerScheduleParams.serializer())?.let { setPowerSchedule(it) } ?: invalid()
        DeviceCommandKind.REFRESH_CONTENT -> refreshContent()
        DeviceCommandKind.ROTATE_CREDENTIALS -> rotateCredentials()
        DeviceCommandKind.SCREEN_OFF -> screen(off = true)
        DeviceCommandKind.SCREEN_ON -> screen(off = false)
    }

    /** 更新内容：下载（差分优先、断点续传、限速）→ 校验 → 切换（可等空闲）；进度按阶段回执，结果带内容哈希与途径 */
    private suspend fun updateContent(p: UpdateContentParams, progress: (JsonObject) -> Unit): CommandOutcome {
        val updater = content ?: return CommandOutcome.rejected("not_supported", "这台终端没有启用网络内容下发")
        // 提示条先亮起来，再开始下载（B3-5）：不必等进度页，命令一到就有反馈
        notices?.onUpdateContent(p)
        val outcome = updater.update(p) { step ->
            progress(DeviceProtocol.json.encodeToJsonElement(UpdateContentProgress.serializer(), step) as JsonObject)
        }
        return when (outcome) {
            is UpdateOutcome.Succeeded ->
                CommandOutcome.ok(DeviceProtocol.json.encodeToJsonElement(UpdateContentResult.serializer(), outcome.result) as JsonObject)
            is UpdateOutcome.Failed -> CommandOutcome.failed(outcome.key, outcome.message)
        }
    }

    /** 刷新内容：按期望版本对账；需要更新时 api 已下发 updateContent（网关推送，按指令 ID 去重），回执带对账结果 */
    private suspend fun refreshContent(): CommandOutcome {
        val r = reconciler ?: return CommandOutcome.rejected("not_supported", "这台终端没有启用网络内容下发")
        return try {
            // 进度页跟着走：检查中 → 已是最新 / 即将更新（随后 updateContent 的下载进度接着报）
            CommandOutcome.ok(ContentReconciler.resultOf(r.refresh(content?.monitor, DeviceContentTrigger.COMMAND)))
        } catch (e: DeviceApiException) {
            CommandOutcome.failed("reconcile_failed", "查询应有的内容版本失败：${DeviceErrorText.of(e)}")
        } catch (e: IOException) {
            CommandOutcome.failed("network", "查询应有的内容版本失败：连不上服务器")
        }
    }

    /** 轮换凭据：新密钥双签换凭据，旧凭据立即作废；长连接用新令牌续期不断线 */
    private suspend fun rotateCredentials(): CommandOutcome {
        val r = rotator ?: return CommandOutcome.rejected("not_supported", "这台终端不支持凭据轮换")
        return try {
            when (val result = r.rotate()) {
                is RotationResult.Rotated -> CommandOutcome.ok(
                    buildJsonObject {
                        put("credentialId", result.credentialId)
                        put("rotatedAt", result.rotatedAt)
                    },
                )
                RotationResult.NotActivated -> CommandOutcome.rejected("not_activated", "终端还没有激活")
            }
        } catch (e: DeviceApiException) {
            CommandOutcome.failed("rotate_failed", "凭据轮换被拒：${DeviceErrorText.of(e)}")
        } catch (e: IOException) {
            CommandOutcome.failed("network", "凭据轮换失败：连不上服务器")
        }
    }

    private fun <T> params(obj: JsonObject, serializer: KSerializer<T>): T? =
        runCatching { DeviceProtocol.json.decodeFromJsonElement(serializer, obj) }.getOrNull()

    private companion object {
        const val INLINE_MAX_WIDTH = 640
        const val INLINE_MAX_BYTES = 120 * 1024
    }

    private fun invalid() = CommandOutcome.rejected("invalid_params", "指令参数不完整或格式不对")

    private fun reboot(): CommandOutcome {
        if (!KioskPolicy.isDeviceOwner(context)) {
            return CommandOutcome.rejected("not_device_owner", "终端不是 Device Owner，系统不允许应用重启设备；按装机说明设为 Device Owner 后可用")
        }
        // 先回执 succeeded，再重启（重启后同一指令重复下发会被台账去重，不会再重启一次）
        return CommandOutcome.ok(buildJsonObject { put("method", "device_owner") }) {
            KioskPolicy.dpm(context).reboot(KioskPolicy.admin(context))
        }
    }

    private suspend fun screenshot(p: ScreenshotParams): CommandOutcome {
        val activity = CurrentActivity.get() ?: return CommandOutcome.failed("no_window", "导览界面不在前台，无法截取")
        val bitmap = capture(activity) ?: return CommandOutcome.failed("capture_failed", "截取窗口画面失败")
        val url = p.uploadUrl
        if (url == null) {
            // 还没有签名上传地址：按约定把小图内联进回执 result.image（网关单帧上限 256 KB）
            val inline = withContext(Dispatchers.Default) { inlineJpeg(bitmap, p.maxWidth.toInt()) }
                ?: return CommandOutcome.failed("too_large", "截图压缩后仍超过回执大小上限")
            return CommandOutcome.ok(
                buildJsonObject {
                    put("image", "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(inline.bytes))
                    put("width", inline.width)
                    put("height", inline.height)
                    put("bytes", inline.bytes.size)
                },
            )
        }
        val (w, h) = ScreenshotSizing.target(bitmap.width, bitmap.height, p.maxWidth)
        val scaled = if (w == bitmap.width) bitmap else Bitmap.createScaledBitmap(bitmap, w, h, true)
        val bytes = withContext(Dispatchers.Default) { jpeg(scaled, 85) }
        return when (val r = uploader.upload(url, bytes)) {
            is UploadResult.Uploaded -> CommandOutcome.ok(
                buildJsonObject {
                    put("uploaded", true)
                    put("width", scaled.width)
                    put("height", scaled.height)
                    put("bytes", r.bytes)
                },
            )
            is UploadResult.Failed -> CommandOutcome.failed("upload_failed", r.message)
        }
    }

    private class Encoded(val bytes: ByteArray, val width: Int, val height: Int)

    /** 宽 ≤ 640（且不超过 maxWidth），JPEG ≤ 120 KB：先降质量，再缩尺寸 */
    private fun inlineJpeg(bitmap: Bitmap, maxWidth: Int): Encoded? {
        var width = minOf(INLINE_MAX_WIDTH, maxWidth.coerceAtLeast(160))
        while (width >= 160) {
            val scaled = scale(bitmap, width)
            for (quality in intArrayOf(70, 55, 40)) {
                val bytes = jpeg(scaled, quality)
                if (bytes.size <= INLINE_MAX_BYTES) return Encoded(bytes, scaled.width, scaled.height)
            }
            width = (width * 0.75f).roundToInt()
        }
        return null
    }

    private fun scale(bitmap: Bitmap, maxWidth: Int): Bitmap =
        if (bitmap.width > maxWidth) {
            Bitmap.createScaledBitmap(bitmap, maxWidth, (bitmap.height * maxWidth.toFloat() / bitmap.width).roundToInt().coerceAtLeast(1), true)
        } else {
            bitmap
        }

    private fun jpeg(bitmap: Bitmap, quality: Int): ByteArray =
        ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray()

    /** PixelCopy 截自身窗口（API 26+），不需要录屏授权，也截不到别的应用 */
    private suspend fun capture(activity: Activity): Bitmap? {
        val window = activity.window
        val view = window.decorView
        if (view.width <= 0 || view.height <= 0) return null
        val bitmap = createBitmap(view.width, view.height)
        return suspendCancellableCoroutine { cont ->
            PixelCopy.request(window, bitmap, { result ->
                cont.resume(if (result == PixelCopy.SUCCESS) bitmap else null)
            }, Handler(Looper.getMainLooper()))
        }
    }

    private fun setVolume(level: Long): CommandOutcome {
        val l = level.coerceIn(0, 100)
        displayAudio.setVolume(l / 100f)
        return CommandOutcome.ok(buildJsonObject { put("volume", (displayAudio.volume() * 100).roundToInt()) })
    }

    private fun setBrightness(level: Long): CommandOutcome {
        val fraction = level.coerceIn(0, 100) / 100f
        val method = when {
            KioskPolicy.isDeviceOwner(context) && setByDeviceOwner(fraction) -> "system"
            displayAudio.setBrightness(fraction) -> "system"
            else -> null
        }
        if (method != null) {
            ScreenControl.windowBrightness.value = null
            // 回执带实际生效值（与 setVolume 同规矩，第七件·11）：系统亮度读回，读不到才报目标值
            val actual = displayAudio.brightness()?.let { (it * 100).roundToInt() } ?: level.coerceIn(0, 100).toInt()
            return CommandOutcome.ok(buildJsonObject { put("brightness", actual); put("method", method) })
        }
        // 没有系统亮度权限：只调导览窗口自身的亮度（导览界面常驻前台，效果相同；退出导览后不保留）
        ScreenControl.windowBrightness.value = fraction
        return CommandOutcome.ok(buildJsonObject { put("brightness", (fraction * 100).roundToInt()); put("method", "window") })
    }

    private fun setByDeviceOwner(fraction: Float): Boolean = runCatching {
        val dpm = KioskPolicy.dpm(context)
        val admin = KioskPolicy.admin(context)
        dpm.setSystemSetting(admin, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL.toString())
        dpm.setSystemSetting(admin, Settings.System.SCREEN_BRIGHTNESS, (fraction * 255).roundToInt().toString())
        true
    }.getOrDefault(false)

    private fun screen(off: Boolean): CommandOutcome {
        ScreenControl.screenOff.value = off
        // 回执读回状态源的实际值（与 setVolume 同规矩，第七件·11）
        return CommandOutcome.ok(buildJsonObject { put("screenOn", !ScreenControl.screenOff.value); put("method", "overlay") })
    }

    private fun setPowerSchedule(p: SetPowerScheduleParams): CommandOutcome {
        val plan = try {
            PowerPlans.from(p)
        } catch (e: IllegalArgumentException) {
            return CommandOutcome.rejected("invalid_params", e.message ?: "开关机计划无效")
        }
        PowerAlarms.save(context, p)
        val scheduled = PowerAlarms.reschedule(context)
        // 交给主板的是此刻生效的那份：指令清空计划时回到内容包定制里的计划，而不是把主板计划一并清掉
        val hardware = PowerAlarms.syncHardware(context, powerScheduler)
        return CommandOutcome.ok(
            buildJsonObject {
                put("rules", plan.rules.size)
                put("screenSchedule", if (plan.rules.isEmpty()) "cleared" else "applied")
                put("nextEvent", scheduled.next?.let { DeviceProtocol.iso(it.atMs) })
                put("nextEventKind", scheduled.next?.kind?.name?.lowercase())
                put("exactAlarm", scheduled.exact)
                put("hardwarePower", if (hardware.isSuccess) "applied" else "unsupported")
                hardware.exceptionOrNull()?.let { put("hardwarePowerMessage", it.message) }
            },
        )
    }
}
