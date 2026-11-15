package com.zhijing.core.network

import com.zhijing.core.activation.await
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import kotlin.math.roundToInt

/** 截屏上传的尺寸：按 maxWidth 等比缩小（不放大），宽限 160–3840 */
object ScreenshotSizing {
    fun target(width: Int, height: Int, maxWidth: Long): Pair<Int, Int> {
        val limit = maxWidth.coerceIn(160, 3840).toInt()
        if (width <= limit) return width to height
        return limit to (height * limit.toDouble() / width).roundToInt().coerceAtLeast(1)
    }
}

/** 一次上传的结果：成功带字节数；失败带 HTTP 状态（网络错为 null） */
sealed interface UploadResult {
    data class Uploaded(val bytes: Int) : UploadResult
    data class Failed(val status: Int?, val message: String) : UploadResult
}

/**
 * 截屏原图 PUT 到指令里的签名地址（api 同域 `/v1/device/uploads/screenshots/<指令ID>`，只收 JPEG、≤ 8 MB）。
 * 网络错与 5xx 再试 [retries] 次（间隔 [retryDelayMs]）；4xx（签名过期、不是 JPEG、太大）不重试。
 */
class ScreenshotUploader(
    private val http: OkHttpClient,
    private val retries: Int = 2,
    private val retryDelayMs: Long = 2_000,
) {
    suspend fun upload(url: String, jpeg: ByteArray): UploadResult {
        var last: UploadResult.Failed = UploadResult.Failed(null, "没有尝试")
        repeat(retries + 1) { attempt ->
            if (attempt > 0) delay(retryDelayMs)
            val request = Request.Builder().url(url).put(jpeg.toRequestBody(JPEG)).build()
            last = try {
                val status = http.newCall(request).await().use { it.code }
                when {
                    status in 200..299 -> return UploadResult.Uploaded(jpeg.size)
                    status in 400..499 -> return UploadResult.Failed(status, "截图上传被拒（HTTP $status）")
                    else -> UploadResult.Failed(status, "截图上传失败（HTTP $status）")
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                UploadResult.Failed(null, "截图上传失败：网络中断")
            }
        }
        return last
    }

    private companion object {
        val JPEG = "image/jpeg".toMediaType()
    }
}
