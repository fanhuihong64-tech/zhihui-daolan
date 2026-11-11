package com.zhijing.terminal.guide

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import com.zhijing.terminal.ui.components.BrandMark
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** 本地图片文件解码成位图（IO 线程）；文件为 null 或解不开时为 null */
@Composable
internal fun rememberImageFile(file: File?): ImageBitmap? {
    val bitmap by produceState<ImageBitmap?>(null, file) {
        value = file?.let { f ->
            withContext(Dispatchers.IO) { runCatching { BitmapFactory.decodeFile(f.path)?.asImageBitmap() }.getOrNull() }
        }
    }
    return bitmap
}

/** 当前配色是不是深色（按页面底色亮度判断，用来挑深底 / 浅底版 Logo） */
@Composable
internal fun isDarkSurface(): Boolean = LocalTerminalColors.current.surfacePage.luminance() < 0.5f

/**
 * 品牌 Logo（按比例缩放，不超过 [maxWidth] × [maxHeight]）；文件解不开时什么都不画。
 */
@Composable
internal fun BrandLogo(file: File, maxWidth: Dp, maxHeight: Dp, modifier: Modifier = Modifier, description: String? = null) {
    val bitmap = rememberImageFile(file) ?: return
    Box(modifier) {
        Image(
            bitmap,
            contentDescription = description,
            contentScale = ContentScale.Fit,
            modifier = Modifier.heightIn(max = maxHeight).widthIn(max = maxWidth),
        )
    }
}

/**
 * 顶栏左侧的标识：项目设了品牌 Logo 就用顶栏版 Logo，没设用知径径印。
 * Logo 还在解码时先留同样大小的空位，不闪一下知径印。
 */
@Composable
internal fun TopBarMark(logo: File?, markSize: Dp, description: String?) {
    if (logo == null) {
        BrandMark(markSize = markSize, description = description)
        return
    }
    val bitmap = rememberImageFile(logo)
    if (bitmap == null) {
        Box(Modifier.size(markSize))
        return
    }
    Image(
        bitmap,
        contentDescription = description,
        contentScale = ContentScale.Fit,
        modifier = Modifier.heightIn(max = markSize).widthIn(max = markSize * 6),
    )
}
