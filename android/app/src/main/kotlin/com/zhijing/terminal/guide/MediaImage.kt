package com.zhijing.terminal.guide

import android.content.Context
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import com.zhijing.core.media.ImageSampling
import com.zhijing.core.media.PixelSize
import com.zhijing.terminal.media.ImageStore
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.ZjEase
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

private sealed interface LoadedImage {
    data object Loading : LoadedImage
    class Ready(val bitmap: ImageBitmap) : LoadedImage
    data object Failed : LoadedImage
}

/**
 * 内容包里的本地图片（WebP / JPEG / PNG）：按容器像素选采样倍数，在 IO 线程解码，解完才上屏。
 *
 * - 解码中保持上一张（[crossfade] 时淡入新图），不闪白；解不开或坏文件显示平的面（surfaceRaised），
 *   不画破图标、不写字。
 * - 容器尺寸最多取到屏幕长边（[ImageSampling.MAX_EDGE] 以内），大图不可能原尺寸进内存。
 * - 淡入用全局唯一曲线 [ZjEase]，时长与详情过渡一致；系统「移除动画」开着时直接换图。
 */
@Composable
fun ZjImage(
    file: File?,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop,
    crossfade: Boolean = false,
) {
    val c = LocalTerminalColors.current
    if (file == null) {
        Box(modifier.background(c.surfaceRaised))
        return
    }
    val context = LocalContext.current
    val density = LocalDensity.current
    val screenLongEdge = remember(context) { screenLongEdgePx(context) }
    BoxWithConstraints(modifier.background(c.surfaceRaised)) {
        val containerW = if (maxWidth.value.isFinite() && maxWidth.value > 0f) with(density) { maxWidth.roundToPx() } else 0
        val containerH = if (maxHeight.value.isFinite() && maxHeight.value > 0f) with(density) { maxHeight.roundToPx() } else 0
        val target = ImageSampling.targetFromContainer(containerW, containerH, screenLongEdge)
        val state by produceState<LoadedImage>(LoadedImage.Loading, file.path, file.lastModified(), target) {
            value = LoadedImage.Loading
            val bitmap = withContext(Dispatchers.IO) {
                runCatching {
                    ImageStore.load(file, target, cover = contentScale == ContentScale.Crop, edgeLimit = screenLongEdge)
                }.getOrNull()
            }
            value = if (bitmap != null) LoadedImage.Ready(bitmap.asImageBitmap()) else LoadedImage.Failed
        }

        var shown by remember { mutableStateOf<ImageBitmap?>(null) }
        var underneath by remember { mutableStateOf<ImageBitmap?>(null) }
        val fade = remember { Animatable(1f) }
        val reduced = reducedMotion()
        LaunchedEffect(state) {
            when (val s = state) {
                is LoadedImage.Ready -> {
                    if (shown === s.bitmap) return@LaunchedEffect
                    if (crossfade && shown != null && !reduced) {
                        underneath = shown
                        shown = s.bitmap
                        fade.snapTo(0f)
                        fade.animateTo(1f, tween(DetailTransition.DURATION_MS, easing = ZjEase))
                        underneath = null
                    } else {
                        underneath = null
                        shown = s.bitmap
                        fade.snapTo(1f)
                    }
                }
                LoadedImage.Failed -> {
                    underneath = null
                    shown = null
                }
                LoadedImage.Loading -> Unit
            }
        }

        underneath?.let { Image(it, contentDescription = null, contentScale = contentScale, modifier = Modifier.fillMaxSize()) }
        shown?.let {
            Image(
                it,
                contentDescription = null,
                contentScale = contentScale,
                modifier = Modifier
                    .fillMaxSize()
                    .alpha(if (underneath != null) fade.value else 1f),
            )
        }
    }
}

/**
 * 视频首帧还没出来 / 出错时盖在画面上的那张：有封面帧用封面帧，没有就是平的面（surfaceRaised）。
 * 不写说明、不画破图标；详情轮播与屏保共用同一块。
 */
@Composable
fun VideoPoster(poster: File?, modifier: Modifier = Modifier) {
    if (poster != null) {
        ZjImage(poster, modifier)
    } else {
        Box(modifier.background(LocalTerminalColors.current.surfaceRaised))
    }
}

/** 屏幕长边像素（当前方向的宽高取大者）；解码目标不许超过它 */
private fun screenLongEdgePx(context: Context): Int {
    val metrics = context.resources.displayMetrics
    return maxOf(metrics.widthPixels, metrics.heightPixels).coerceAtLeast(1)
}

/**
 * Logo 一类「按给出的最大尺寸显示」的图：解码目标按 [maxWidth] × [maxHeight] 算（只缩不放），
 * 解完返回；还没解好或解不开时为 null，调用方自己决定留白还是画别的。
 */
@Composable
internal fun rememberImageFile(file: File?, maxWidth: Dp, maxHeight: Dp): ImageBitmap? {
    val density = LocalDensity.current
    val target = remember(density, maxWidth, maxHeight) {
        PixelSize(
            with(density) { maxWidth.roundToPx() }.coerceAtLeast(1),
            with(density) { maxHeight.roundToPx() }.coerceAtLeast(1),
        )
    }
    val bitmap by produceState<ImageBitmap?>(null, file?.path, file?.lastModified(), target) {
        value = file?.let { f ->
            withContext(Dispatchers.IO) { runCatching { ImageStore.load(f, target) }.getOrNull() }?.asImageBitmap()
        }
    }
    return bitmap
}
