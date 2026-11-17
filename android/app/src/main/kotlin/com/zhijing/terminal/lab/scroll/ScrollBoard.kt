package com.zhijing.terminal.lab.scroll

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjObject
import com.zhijing.terminal.ui.theme.scaledForUi
import kotlin.math.roundToInt

/**
 * ② 点位立牌：一块立在纸上的小木牌，能在纸上按。
 *
 * - 牌面写点位名（中文短名 / 英文完整单词），不取首字母；牌宽按名字量出来，
 *   72–180dp 之间伸展，超宽按词换行，绝不按字母拆；
 * - 起立：绕底边从纸面转起来（rotationX -78° → 0），底部落影随高度变浓；
 * - 落定：最后 18% 做一次 1.02 → 1.00 的收形，是「轻微弹性」，不来回弹；
 * - 选中：整块升高 12dp、放大一点、边框换成朱砂实色，全名一行显示；未选中的收矮；
 * - 按下：下沉 2dp、缩 0.98（与按钮同一套手感，150ms）。
 *
 * 牌是「牌」不是圆点：有杆、有面、有影，位置就是它代表的地点；触控区 ≥80×108。
 */
@Composable
internal fun ScrollBoard(
    point: ScrollMapPoint,
    anchor: Offset,
    rise: Float,
    selected: Boolean,
    showNames: Boolean,
    onSelect: () -> Unit,
    modifier: Modifier = Modifier,
    scale: Float = 1f,
    /** 待机长卷里的牌只是画面，不可点、不进无障碍焦点；正式地图 / 样板保持 true */
    interactive: Boolean = true,
) {
    val colors = LocalTerminalColors.current
    val metrics = LocalTerminalMetrics.current
    val density = LocalDensity.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val press by animateFloatAsState(
        targetValue = if (pressed) 1f else 0f,
        animationSpec = tween(ZjObject.durationPressMs, easing = ZjObject.ease),
        label = "board-press",
    )
    val picked by animateFloatAsState(
        targetValue = if (selected) 1f else 0f,
        animationSpec = tween(ZjObject.durationMenuMs, easing = ZjObject.ease),
        label = "board-selected",
    )

    val measurer = rememberTextMeasurer()
    val uiScale = metrics.uiScale
    val nameStyle: TextStyle = remember(uiScale) {
        TerminalType.caption.copy(textAlign = TextAlign.Center).scaledForUi(uiScale)
    }
    val maxTextPx = with(density) { metrics.scaled(156.dp).roundToPx() }
    val measured = remember(measurer, nameStyle, point.name, maxTextPx) {
        measurer.measure(
            text = AnnotatedString(point.name),
            style = nameStyle,
            maxLines = 2,
            constraints = Constraints(maxWidth = maxTextPx),
        )
    }
    val textWidth = with(density) { measured.size.width.toDp() }
    val padH = metrics.scaled(10.dp)
    val plateW = (textWidth + padH * 2f).coerceIn(metrics.scaled(72.dp), metrics.scaled(180.dp))
    val plateH = if (measured.lineCount > 1) metrics.scaled(96.dp) else metrics.scaled(76.dp)
    val touchW = maxOf(metrics.scaled(80.dp), plateW + metrics.scaled(12.dp)) * scale
    val touchH = maxOf(metrics.scaled(108.dp), plateH + metrics.scaled(24.dp)) * scale
    val postH = metrics.scaled(16.dp)

    val isSelected = selected
    val easedRise = ScrollMapTimeline.easedLocal(rise)
    val settle = if (rise > 0.82f) 1f + 0.02f * (1f - ((rise - 0.82f) / 0.18f).coerceIn(0f, 1f)) else 1f
    val shape = RoundedCornerShape(metrics.scaled(ZjObject.tag))
    val borderColor = if (selected) colors.actionFill else colors.textPrimary.copy(alpha = 0.82f)
    val borderWidth = if (selected) metrics.scaled(2.dp) else metrics.scaled(1.5.dp)

    val interactionModifier = if (interactive) {
        Modifier
            .semantics {
                contentDescription = point.name
                this.selected = isSelected
            }
            .clickable(
                interactionSource = interaction,
                indication = null,
                role = Role.Button,
                onClick = onSelect,
            )
    } else {
        Modifier
    }

    Box(
        modifier
            .size(touchW, touchH)
            .offset { IntOffset((anchor.x - touchW.toPx() / 2f).roundToInt(), (anchor.y - touchH.toPx()).roundToInt()) }
            .zIndex(anchor.y)
            .then(interactionModifier),
    ) {
        // 落影留在纸面上，不跟着牌一起转；牌越高影越浓
        Canvas(Modifier.fillMaxSize()) {
            val foot = size.height - 2.dp.toPx()
            val shadowW = plateW.toPx() * scale * (0.62f + 0.24f * easedRise)
            val alpha = 0.04f + 0.09f * easedRise
            drawOval(
                colors.textPrimary.copy(alpha = alpha * 0.55f),
                topLeft = Offset(size.width / 2f - shadowW * 0.72f, foot - 4.dp.toPx() * scale),
                size = Size(shadowW * 1.44f, 16.dp.toPx() * scale),
            )
            drawOval(
                colors.textPrimary.copy(alpha = alpha),
                topLeft = Offset(size.width / 2f - shadowW / 2f, foot - 3.dp.toPx() * scale),
                size = Size(shadowW, 10.dp.toPx() * scale),
            )
        }

        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer {
                    transformOrigin = TransformOrigin(0.5f, 1f)
                    rotationX = -78f * (1f - easedRise)
                    cameraDistance = 18f * density.density
                    translationY = -12.dp.toPx() * picked + 2.dp.toPx() * press
                    val pressScale = 1f - (1f - ZjObject.pressScale) * press
                    scaleX = (0.94f + 0.06f * picked) * settle * pressScale * scale
                    scaleY = (0.86f + 0.14f * picked) * settle * pressScale * scale
                    alpha = (rise / 0.22f).coerceIn(0f, 1f)
                },
        ) {
            Box(
                Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = metrics.scaled(2.dp))
                    .size(4.dp, postH)
                    .background(colors.textPrimary.copy(alpha = 0.82f), CircleShape),
            )
            Box(
                Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = postH - metrics.scaled(2.dp))
                    .size(plateW, plateH)
                    .background(colors.surfaceRaised, shape)
                    .border(borderWidth, borderColor, shape),
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier
                        .matchParentSize()
                        .padding(metrics.scaled(4.dp))
                        .border(
                            metrics.scaled(1.dp),
                            colors.textPrimary.copy(alpha = 0.16f),
                            shape,
                        ),
                )
                if (showNames) {
                    Txt(
                        text = point.name,
                        style = TerminalType.caption.copy(textAlign = TextAlign.Center),
                        color = colors.textPrimary,
                        modifier = Modifier.padding(horizontal = metrics.scaled(6.dp)),
                        maxLines = 2,
                    )
                }
            }
        }
    }
}
