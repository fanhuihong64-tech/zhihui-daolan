package com.zhijing.terminal.ui.objects

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjObject
import kotlinx.coroutines.launch

/**
 * 物件语法（《形状即用法》）的五种基件与流程记号，与后台 web/apps/admin/src/objects 同名同义：
 * 一种外观只对应一种用法，页面只许拼这些基件，不再自写阴影 / 圆角 / 渐变数值。
 *
 * - [ZjSurface] 纸面：平、无影无边、不可点，碰了没反应；
 * - [ZjCard] 卡片：微浮起 + 细边，点开看里面；
 * - [ZjButton] 按钮：实心胶囊 + 底部暗边，按下就执行（危险按钮要按住 1 秒）；
 * - [ZjGrip] 抓手件：浮起 + 左侧三条握纹，按住抬起、跟手，拖到凹槽上放下；
 * - [ZjSlot] 凹槽：内凹浅底 + 圆头虚线，东西靠近时亮起。
 *
 * [state] 非 null 时强制外观（样板页并排展示用）；为 null 时由真实交互自己得出。
 * 触控区一律 ≥64dp。
 */
enum class ZjObjectState { Idle, Hover, Active, Selected, Disabled, Over }

/* ── 纸面 ─────────────────────────────────────────────────────── */

/** 纸面：只能看。没有底色变化、没有点按反馈，也不接受点击。 */
@Composable
fun ZjSurface(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(modifier, contentAlignment = Alignment.CenterStart) { content() }
}

/* ── 卡片 ─────────────────────────────────────────────────────── */

/**
 * 卡片：微浮起 + 1dp 细边，点开看里面。按下时面阶落回抬起色、影消失、缩 0.99；
 * [selected] 用朱砂细边；[accent] 是重点卡，用晨光渐变 1dp 描边（渐变只给主按钮、重点卡、Logo）。
 * [onClick] 为 null 时不可点，仍是卡片外观（只是不响应）。
 */
@Composable
fun ZjCard(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    selected: Boolean = false,
    accent: Boolean = false,
    enabled: Boolean = true,
    state: ZjObjectState? = null,
    description: String? = null,
    contentPadding: Dp = 24.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val live = when {
        !enabled -> ZjObjectState.Disabled
        pressed -> ZjObjectState.Active
        selected -> ZjObjectState.Selected
        else -> ZjObjectState.Idle
    }
    val s = state ?: live
    val shape = RoundedCornerShape(m.scaled(ZjObject.card))
    val active = s == ZjObjectState.Active
    val disabled = s == ZjObjectState.Disabled
    val borderColor = if (s == ZjObjectState.Selected) c.actionFill else c.lineHairline
    val scale by animateFloatAsState(
        if (active) 0.99f else 1f,
        tween(ZjObject.durationPressMs, easing = ZjObject.ease),
        label = "card-scale",
    )
    val elevation by animateDpAsState(
        when {
            disabled || active -> 0.dp
            s == ZjObjectState.Hover -> m.scaled(ZjObject.shadowFloat)
            else -> m.scaled(ZjObject.shadowCard)
        },
        tween(ZjObject.durationPressMs, easing = ZjObject.ease),
        label = "card-elevation",
    )
    Column(
        modifier = modifier
            .heightIn(min = m.scaled(ZjObject.touchMin))
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .then(
                if (elevation > 0.dp) {
                    Modifier.shadow(
                        elevation = elevation,
                        shape = shape,
                        ambientColor = c.textPrimary.copy(alpha = ZjObject.shadowAlpha),
                        spotColor = c.textPrimary.copy(alpha = ZjObject.shadowAlpha),
                    )
                } else {
                    Modifier
                },
            )
            .clip(shape)
            .background(if (active) c.surfaceRaised else c.surfacePanel)
            .then(
                if (accent && !disabled) {
                    Modifier.drawBehind {
                        val stroke = m.scaled(1.dp).toPx()
                        val radius = CornerRadius(m.scaled(ZjObject.card).toPx(), m.scaled(ZjObject.card).toPx())
                        drawRoundRect(
                            brush = ZjObject.sweep(c.actionFill, c.actionGold),
                            size = size,
                            cornerRadius = radius,
                        )
                        drawRoundRect(
                            color = if (active) c.surfaceRaised else c.surfacePanel,
                            topLeft = Offset(stroke, stroke),
                            size = Size(size.width - stroke * 2, size.height - stroke * 2),
                            cornerRadius = CornerRadius(
                                (m.scaled(ZjObject.card).toPx() - stroke).coerceAtLeast(0f),
                                (m.scaled(ZjObject.card).toPx() - stroke).coerceAtLeast(0f),
                            ),
                        )
                    }
                } else {
                    Modifier.border(m.scaled(ZjObject.hairline), borderColor, shape)
                },
            )
            .graphicsLayer { alpha = if (disabled) 0.45f else 1f }
            .then(
                when {
                    onClick != null && enabled -> Modifier
                        // 合并成一个节点：读屏读到一个完整的卡片，而不是散落的几段文字
                        .semantics(mergeDescendants = true) {
                            role = Role.Button
                            if (description != null) contentDescription = description
                        }
                        .clickable(interactionSource = interaction, indication = null) { onClick() }
                    description != null -> Modifier.semantics { contentDescription = description }
                    else -> Modifier
                },
            )
            .padding(m.scaled(contentPadding)),
        verticalArrangement = Arrangement.spacedBy(m.scaled(8.dp)),
    ) { content() }
}

/* ── 按钮 ─────────────────────────────────────────────────────── */

enum class ZjButtonVariant { Primary, Secondary, Danger }

/** 按钮的外形几何：厚度（底部暗边）、影、是否胶囊。禁用态统一是平的，与可按的胶囊一眼分开。 */
internal data class ZjButtonGeometry(
    val edge: Dp,
    val shadow: Dp,
    val pill: Boolean,
)

/** 按钮几何只由「可用 / 按下」决定，页面和样板页共用；单测直接验这里。 */
internal fun zjButtonGeometry(enabled: Boolean, active: Boolean): ZjButtonGeometry = when {
    !enabled -> ZjButtonGeometry(edge = 0.dp, shadow = 0.dp, pill = false)
    active -> ZjButtonGeometry(edge = 0.dp, shadow = 0.dp, pill = true)
    else -> ZjButtonGeometry(edge = ZjObject.buttonEdge, shadow = 0.dp, pill = true)
}

/**
 * 按钮：实心胶囊 + 底部 2dp 暗边（厚度），按下暗边消失、下沉 2dp、缩 0.98。
 * - Primary 用晨光渐变，一屏只许一个（最该按的那一个）；
 * - Secondary 是卡片色实心 + 细边，按下改抬升色；
 * - Danger 同形危险色，按住 1 秒才执行：底部有一条按住进度，松手退回。
 *
 * [enabled] = false 时是「平」的：三种变体统一成 10dp 圆角的抬升色实底 + 弱色字，
 * 没有渐变、色底、描边、厚度、影，也没有按压反馈——它不再长得像一颗能按的胶囊。
 * [holdProgress] 只给样板页静态展示按住进度用，正常运行由手指按住驱动。
 * [height] / [horizontalPadding] 给键盘键、地图小键这类固定尺寸的按钮用。
 */
@Composable
fun ZjButton(
    variant: ZjButtonVariant,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    state: ZjObjectState? = null,
    holdMs: Int = ZjObject.holdMs,
    holdProgress: Float? = null,
    height: Dp = TerminalTokens.Touch.regular,
    horizontalPadding: Dp = TerminalTokens.Space.block,
    contentSpacing: Dp = 12.dp,
    content: @Composable RowScope.() -> Unit,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val density = LocalDensity.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val danger = variant == ZjButtonVariant.Danger
    val hold = remember { Animatable(0f) }
    var holding by remember { mutableStateOf(false) }
    // 危险按钮的「按住」：按下开始、松手或滑出取消；不用 clickable，免得读屏动作和触摸动作各来一遍
    val pressedLive = if (danger) holding else pressed

    LaunchedEffect(holding, danger, enabled) {
        if (!danger) return@LaunchedEffect
        if (holding && enabled) {
            hold.animateTo(1f, tween(holdMs, easing = LinearEasing))
            if (hold.value >= 1f) {
                onClick?.invoke()
                hold.snapTo(0f)
            }
        } else if (hold.value > 0f) {
            hold.animateTo(0f, tween(ZjObject.durationPressMs, easing = ZjObject.ease))
        }
    }

    val live = when {
        !enabled -> ZjObjectState.Disabled
        pressedLive -> ZjObjectState.Active
        else -> ZjObjectState.Idle
    }
    val s = state ?: live
    val disabled = s == ZjObjectState.Disabled
    val active = s == ZjObjectState.Active
    val scale by animateFloatAsState(
        if (active) ZjObject.pressScale else 1f,
        tween(ZjObject.durationPressMs, easing = ZjObject.ease),
        label = "btn-scale",
    )
    val sink by animateFloatAsState(
        if (active) with(density) { m.scaled(ZjObject.buttonPress).toPx() } else 0f,
        tween(ZjObject.durationPressMs, easing = ZjObject.ease),
        label = "btn-sink",
    )

    val fill = when (variant) {
        ZjButtonVariant.Primary -> ZjObject.sweep(c.actionFill, c.actionGold)
        ZjButtonVariant.Secondary -> Brush.linearGradient(listOf(c.surfacePanel, c.surfacePanel), Offset.Zero, Offset.Infinite)
        ZjButtonVariant.Danger -> Brush.linearGradient(listOf(c.dangerFill, c.dangerFill), Offset.Zero, Offset.Infinite)
    }
    val edgeColor = when (variant) {
        ZjButtonVariant.Primary -> c.actionEdge
        ZjButtonVariant.Secondary -> c.lineHairline
        ZjButtonVariant.Danger -> c.dangerEdge
    }
    val labelColor = when {
        disabled -> c.textMuted
        variant == ZjButtonVariant.Secondary -> c.textPrimary
        else -> c.actionOnFill
    }
    val geometry = zjButtonGeometry(enabled = enabled && s != ZjObjectState.Disabled, active = active)
    val edgeDp = if (geometry.edge == 0.dp) 0.dp else m.scaled(geometry.edge)
    // 禁用是 10dp 圆角的平实底，不是胶囊：形状本身就和次按钮分开，不靠一句说明
    val shape = if (geometry.pill) RoundedCornerShape(percent = 50) else RoundedCornerShape(m.scaled(ZjObject.control))
    val hairlinePx = with(density) { m.scaled(ZjObject.hairline).toPx() }

    Box(
        modifier = modifier
            .heightIn(min = m.scaled(height))
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                translationY = sink
            }
            .clip(shape)
            .drawBehind {
                if (disabled || !geometry.pill) {
                    // 禁用：平的一整块抬升色，无描边、无底边、无影；不挂点击，按压也没有反馈
                    drawRoundRect(
                        color = c.surfaceRaised,
                        size = size,
                        cornerRadius = CornerRadius(m.scaled(ZjObject.control).toPx(), m.scaled(ZjObject.control).toPx()),
                    )
                    return@drawBehind
                }
                val edge = edgeDp.toPx()
                if (edge > 0f) {
                    drawRoundRect(edgeColor, size = size, cornerRadius = CornerRadius(size.height / 2, size.height / 2))
                }
                val fillHeight = size.height - edge
                val radius = CornerRadius(fillHeight / 2, fillHeight / 2)
                drawRoundRect(
                    brush = fill,
                    topLeft = Offset.Zero,
                    size = Size(size.width, fillHeight),
                    cornerRadius = radius,
                )
                if (variant == ZjButtonVariant.Secondary) {
                    drawRoundRect(
                        color = c.lineHairline,
                        topLeft = Offset(hairlinePx / 2, hairlinePx / 2),
                        size = Size(size.width - hairlinePx, fillHeight - hairlinePx),
                        cornerRadius = radius,
                        style = Stroke(width = hairlinePx),
                    )
                }
                if (active) {
                    // 按下：整块压暗一档（主按钮渐变约 8%），与下沉 / 缩 0.98 / 暗边消失一起看出「按下去了」
                    drawRect(Color.Black.copy(alpha = 0.08f))
                }
            }
            .drawWithContent {
                drawContent()
                if (danger && !disabled) {
                    // 按住进度：胶囊底部一条 ≥4dp 的圆头进度条，长度按进度占满内宽
                    val p = (holdProgress ?: hold.value).coerceIn(0f, 1f)
                    if (p > 0f) {
                        val inset = m.scaled(16.dp).toPx()
                        val bar = m.scaled(4.dp).toPx()
                        val y = size.height - bar - m.scaled(8.dp).toPx()
                        drawRoundRect(
                            color = Color.White.copy(alpha = 0.65f),
                            topLeft = Offset(inset, y),
                            size = Size((size.width - inset * 2) * p, bar),
                            cornerRadius = CornerRadius(bar / 2, bar / 2),
                        )
                    }
                }
            }
            .then(
                if (!enabled || disabled || onClick == null) {
                    Modifier
                } else if (danger) {
                    Modifier.pointerInput(enabled) {
                        detectTapGestures(
                            onPress = {
                                holding = true
                                tryAwaitRelease()
                                holding = false
                            },
                        )
                    }
                } else {
                    Modifier.clickable(interactionSource = interaction, indication = null, role = Role.Button) { onClick() }
                },
            )
            .semantics(mergeDescendants = true) {
                role = Role.Button
                if (danger && enabled && onClick != null) {
                    // 读屏走单击动作（按住 1 秒对读屏用户不可用），视觉与触摸仍要按住
                    onClick(label = null) {
                        onClick()
                        true
                    }
                }
                if (disabled) disabled()
            }
            .padding(horizontal = m.scaled(horizontalPadding)),
        contentAlignment = Alignment.Center,
    ) {
        CompositionLocalProvider(LocalButtonColor provides labelColor) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(m.scaled(contentSpacing)),
            ) { content() }
        }
    }
}

/** 按钮上的文字色（供 [ZjButtonLabel] 取；按钮之外没有意义）。 */
private val LocalButtonColor = staticCompositionLocalOf { Color.White }

/** 按钮里的一行文字：字重 500，按当前变体取白字或墨字。 */
@Composable
fun ZjButtonLabel(text: String, style: androidx.compose.ui.text.TextStyle = TerminalType.item) {
    Txt(text, style, LocalButtonColor.current, maxLines = 1)
}

/* ── 抓手件 ───────────────────────────────────────────────────── */

/** 凹槽登记处：抓手件拖动时按屏幕坐标找落点，靠近的凹槽自己亮起。 */
object ZjSlotRegistry {
    private val slots = mutableStateMapOf<String, Rect>()
    var overId by mutableStateOf<String?>(null)
        private set

    fun register(id: String, bounds: Rect) {
        slots[id] = bounds
    }

    fun unregister(id: String) {
        slots.remove(id)
        if (overId == id) overId = null
    }

    fun hit(point: Offset): String? {
        val found = slots.entries.lastOrNull { it.value.contains(point) }?.key
        overId = found
        return found
    }

    fun clear() {
        overId = null
    }
}

/**
 * 抓手件：浮起 + 左侧三条圆头握纹，能拖走。按住抬起（投影加深、-0.8°、1.02 倍）、跟手移动；
 * 松手落在凹槽上时回调 [onDrop]，拖动期间凹槽由 [ZjSlotRegistry] 点亮。触控高度 ≥64dp。
 */
@Composable
fun ZjGrip(
    id: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    state: ZjObjectState? = null,
    onDrop: ((slotId: String) -> Unit)? = null,
    content: @Composable RowScope.() -> Unit,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    var dragging by remember { mutableStateOf(false) }
    var topLeft by remember { mutableStateOf(Offset.Zero) }
    val offset = remember { Animatable(Offset.Zero, Offset.VectorConverter) }
    val scope = rememberCoroutineScope()
    val s = when {
        !enabled -> ZjObjectState.Disabled
        state != null -> state
        dragging -> ZjObjectState.Active
        else -> ZjObjectState.Idle
    }
    val disabled = s == ZjObjectState.Disabled
    val active = s == ZjObjectState.Active
    val scale by animateFloatAsState(
        if (active) ZjObject.gripScale else 1f,
        tween(ZjObject.durationPressMs, easing = ZjObject.ease),
        label = "grip-scale",
    )
    val tilt by animateFloatAsState(
        if (active) ZjObject.gripTiltDeg else 0f,
        tween(ZjObject.durationPressMs, easing = ZjObject.ease),
        label = "grip-tilt",
    )
    val elevation by animateDpAsState(
        when {
            disabled -> 0.dp
            active -> m.scaled(ZjObject.shadowGripLift)
            s == ZjObjectState.Hover -> m.scaled(ZjObject.shadowFloat)
            else -> m.scaled(ZjObject.shadowGrip)
        },
        tween(ZjObject.durationPressMs, easing = ZjObject.ease),
        label = "grip-elevation",
    )
    val shape = RoundedCornerShape(m.scaled(ZjObject.grip))

    Row(
        modifier = modifier
            .height(m.scaled(ZjObject.touchMin + 8.dp))
            .graphicsLayer {
                translationX = offset.value.x
                translationY = offset.value.y
                rotationZ = tilt
                scaleX = scale
                scaleY = scale
                alpha = if (disabled) 0.45f else 1f
            }
            .onGloballyPositioned { topLeft = it.positionInRoot() }
            .shadow(
                elevation = elevation,
                shape = shape,
                ambientColor = c.textPrimary.copy(alpha = 0.10f),
                spotColor = c.textPrimary.copy(alpha = 0.10f),
            )
            .clip(shape)
            .background(c.surfacePanel)
            .border(m.scaled(ZjObject.hairline), c.lineHairline, shape)
            .pointerInput(id, enabled) {
                if (!enabled) return@pointerInput
                detectDragGestures(
                    onDragStart = {
                        dragging = true
                        scope.launch { offset.snapTo(Offset.Zero) }
                    },
                    onDrag = { change, amount ->
                        change.consume()
                        scope.launch { offset.snapTo(offset.value + amount) }
                        ZjSlotRegistry.hit(topLeft + offset.value + change.position)
                    },
                    onDragEnd = {
                        val slot = ZjSlotRegistry.hit(topLeft + offset.value)
                        dragging = false
                        scope.launch { offset.animateTo(Offset.Zero, tween(ZjObject.durationPressMs, easing = ZjObject.ease)) }
                        ZjSlotRegistry.clear()
                        if (slot != null) onDrop?.invoke(slot)
                    },
                    onDragCancel = {
                        dragging = false
                        scope.launch { offset.animateTo(Offset.Zero, tween(ZjObject.durationPressMs, easing = ZjObject.ease)) }
                        ZjSlotRegistry.clear()
                    },
                )
            }
            .semantics {
                if (disabled) disabled()
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .width(m.scaled(ZjObject.gripHandle))
                .fillMaxHeight()
                .drawBehind {
                    drawLine(
                        color = c.lineHairline,
                        start = Offset(size.width, 0f),
                        end = Offset(size.width, size.height),
                        strokeWidth = m.scaled(ZjObject.hairline).toPx(),
                    )
                },
            contentAlignment = Alignment.Center,
        ) {
            GripHandle(
                color = if (active) c.textPrimary else c.textSecondary,
                width = m.scaled(ZjObject.gripGlyphWidth),
                height = m.scaled(ZjObject.gripGlyphHeight),
                stroke = m.scaled(ZjObject.iconStroke),
            )
        }
        Row(
            modifier = Modifier.padding(horizontal = m.scaled(20.dp)).fillMaxHeight(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(m.scaled(8.dp)),
        ) { content() }
    }
}

/** 三条圆头握纹（14×20 网格放大到给定尺寸），粗细与图标同一套 1.75/24 感。 */
@Composable
private fun GripHandle(color: Color, width: Dp, height: Dp, stroke: Dp) {
    Canvas(Modifier.size(width, height)) {
        val inset = stroke.toPx() / 2
        for (i in 0..2) {
            val y = size.height * (0.25f + 0.25f * i)
            drawLine(
                color = color,
                start = Offset(inset, y),
                end = Offset(size.width - inset, y),
                strokeWidth = stroke.toPx(),
                cap = StrokeCap.Round,
            )
        }
    }
}

/* ── 凹槽 ─────────────────────────────────────────────────────── */

/**
 * 凹槽：内凹浅底 + 1.5dp 圆头虚线，能放进来。有抓手件靠近时虚线变实、底色提亮、轻微放大；
 * [filled] 表示已经放进了东西，只剩一条细线。最小高度 96dp（触控 ≥64）。
 */
@Composable
fun ZjSlot(
    id: String,
    modifier: Modifier = Modifier,
    state: ZjObjectState? = null,
    filled: Boolean = false,
    enabled: Boolean = true,
    minHeight: Dp = 96.dp,
    horizontalPadding: Dp = 24.dp,
    verticalPadding: Dp = 20.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val over = state?.let { it == ZjObjectState.Over } ?: (ZjSlotRegistry.overId == id)
    val live = when {
        !enabled -> ZjObjectState.Disabled
        over -> ZjObjectState.Over
        else -> ZjObjectState.Idle
    }
    val s = state ?: live
    val disabled = s == ZjObjectState.Disabled
    val isOver = s == ZjObjectState.Over
    val shape = RoundedCornerShape(m.scaled(ZjObject.card))
    val scale by animateFloatAsState(
        if (isOver) ZjObject.slotNearScale else 1f,
        tween(ZjObject.durationPressMs, easing = ZjObject.ease),
        label = "slot-scale",
    )

    DisposableEffect(id) {
        onDispose { ZjSlotRegistry.unregister(id) }
    }

    Column(
        modifier = modifier
            .heightIn(min = m.scaled(minHeight))
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                alpha = if (disabled) 0.45f else 1f
            }
            .onGloballyPositioned { ZjSlotRegistry.register(id, it.boundsInRoot()) }
            .clip(shape)
            .background(if (isOver) c.surfacePanel else c.surfaceRaised)
            .drawBehind {
                // 内凹：上沿一条 8dp 的墨色渐隐，替代内阴影
                if (!isOver) {
                    val depth = m.scaled(8.dp).toPx()
                    drawRect(
                        brush = Brush.verticalGradient(
                            listOf(c.textPrimary.copy(alpha = 0.05f), Color.Transparent),
                            startY = 0f,
                            endY = depth,
                        ),
                        size = Size(size.width, depth),
                    )
                }
                val inset = m.scaled(1.dp).toPx()
                val stroke = m.scaled(ZjObject.slotStroke).toPx()
                val effect = if (!isOver && !filled) {
                    PathEffect.dashPathEffect(
                        floatArrayOf(m.scaled(ZjObject.slotDash).toPx(), m.scaled(ZjObject.slotGap).toPx()),
                    )
                } else {
                    null
                }
                drawRoundRect(
                    color = when {
                        isOver -> c.textSecondary
                        filled -> c.lineHairline
                        else -> c.textPrimary.copy(alpha = 0.22f)
                    },
                    topLeft = Offset(inset, inset),
                    size = Size(size.width - inset * 2, size.height - inset * 2),
                    cornerRadius = CornerRadius(m.scaled(ZjObject.card).toPx(), m.scaled(ZjObject.card).toPx()),
                    style = Stroke(width = stroke, pathEffect = effect, cap = StrokeCap.Round),
                )
            }
            .padding(horizontal = m.scaled(horizontalPadding), vertical = m.scaled(verticalPadding)),
        verticalArrangement = Arrangement.spacedBy(m.scaled(4.dp), Alignment.CenterVertically),
    ) { content() }
}

/* ── 流程记号 ─────────────────────────────────────────────────── */

enum class ZjStepStatus { Done, Current, Todo }

/**
 * 流程记号（Logo 的「终点圆点 + 细环」）：实心=做完、带环=正在这步、空心=还没到。
 * [breathe] 只给「您在这里」用：2s 呼吸的外环，是全系统唯一允许循环动效的地方。
 */
@Composable
fun ZjStepDot(
    status: ZjStepStatus,
    modifier: Modifier = Modifier,
    diameter: Dp = ZjObject.stepSize,
    breathe: Boolean = false,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val box = m.scaled(diameter)
    val phase = if (breathe && status == ZjStepStatus.Current) {
        val t = rememberInfiniteTransition(label = "zj-breath")
        val v by t.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                tween(ZjObject.hereBreathMs, easing = ZjObject.ease),
                RepeatMode.Reverse,
            ),
            label = "breath",
        )
        v
    } else {
        0f
    }
    Canvas(modifier.size(box)) {
        val radius = size.minDimension / 2
        val stroke = m.scaled(ZjObject.iconStroke).toPx()
        if (breathe && status == ZjStepStatus.Current) {
            drawCircle(
                color = c.actionFill.copy(alpha = 0.10f + 0.16f * phase),
                radius = radius * (1f + 0.55f * phase),
                style = Stroke(width = m.scaled(2.dp).toPx()),
            )
        }
        when (status) {
            // 做完 = 与「正在 / 未到」同外径的实心墨圆（不是列表小圆点）
            ZjStepStatus.Done -> drawCircle(color = c.textPrimary, radius = radius)
            ZjStepStatus.Current -> {
                drawCircle(c.actionFill, radius = radius - stroke / 2, style = Stroke(width = stroke))
                drawCircle(
                    color = c.actionFill,
                    radius = radius * (m.scaled(ZjObject.stepCurrentDot).toPx() / size.minDimension),
                )
            }
            ZjStepStatus.Todo -> drawCircle(
                color = c.textPrimary.copy(alpha = 0.14f),
                radius = radius - stroke / 2,
                style = Stroke(width = stroke),
            )
        }
    }
}
