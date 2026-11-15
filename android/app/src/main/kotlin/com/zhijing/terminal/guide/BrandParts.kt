package com.zhijing.terminal.guide

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.terminal.ui.components.BrandMark
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import java.io.File

/** 当前配色是不是深色（按页面底色亮度判断，用来挑深底 / 浅底版 Logo） */
@Composable
internal fun isDarkSurface(): Boolean = LocalTerminalColors.current.surfacePage.luminance() < 0.5f

/**
 * 品牌 Logo（按比例缩放，不超过 [maxWidth] × [maxHeight]）；解码按这两个上限采样，
 * 文件解不开时什么都不画。
 */
@Composable
internal fun BrandLogo(file: File, maxWidth: Dp, maxHeight: Dp, modifier: Modifier = Modifier, description: String? = null) {
    val bitmap = rememberImageFile(file, maxWidth, maxHeight) ?: return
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
    val bitmap = rememberImageFile(logo, markSize * 6, markSize)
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

/** 屏保左上角的 Logo：比顶栏大一档，解码上限同显示上限 */
@Composable
internal fun StandbyLogo(file: File, modifier: Modifier = Modifier) {
    val bitmap = rememberImageFile(file, 420.dp, 96.dp) ?: return
    Box(modifier) {
        Image(bitmap, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.heightIn(max = 96.dp).widthIn(max = 420.dp))
    }
}
