package com.zhijing.terminal.guide.map

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.RectF
import android.graphics.Typeface
import androidx.compose.ui.graphics.toArgb
import androidx.core.graphics.createBitmap
import com.zhijing.core.content.MarkerPlanner
import com.zhijing.core.map.MarkerImages
import com.zhijing.terminal.R
import com.zhijing.terminal.media.ImageStore
import java.io.File
import kotlin.math.ceil
import kotlin.math.min

/**
 * GL 标记位图工厂（第七件·终端地图）：把 MarkerLayer 里 Compose 画的标记（底板、名称牌、聚合泡、
 * 「您在这里」）按同一套几何与颜色改用 Canvas 画成位图，注册进 MapLibre 样式供符号层取用。
 *
 * 内容包没有随包 glyph PBF，符号层 text-field 离线画不出中文，名称只能烘进图里（见 :core
 * MarkerGeoJson 文件头）。字体直接用界面同款的思源黑体 / Geist Mono 资源，保证与 Compose
 * 标记同字形同字号（名称 30、计数 32 中粗、这里牌 24，均为设计单位）。
 *
 * 尺寸口径：位图按 pxPerUnit（每设计单位的物理像素，取 Compose 密度与系统密度较大者保清晰）
 * 生成；符号层 icon-size = Compose 密度 / pxPerUnit 补偿，屏幕上的实际大小与旧覆盖层一致。
 */
object MarkerBitmaps {

    /** 一张待注册进样式的图片：name 是样式内的名字，key 是内容指纹（指纹不变就不必重注册） */
    class Image(val name: String, val key: String, val bitmap: Bitmap)

    // 名称牌几何（设计单位，与 NamePlate 的 Compose 实现对齐：描边 2、内边距 横18/竖6、正文行高 39）
    private const val LABEL_BORDER = 2f
    private const val LABEL_PAD_X = 18f
    private const val LABEL_PAD_Y = 6f
    private const val LABEL_TEXT = 30f
    private const val LABEL_LINE = 39f
    private const val LABEL_HEIGHT = LABEL_LINE + LABEL_PAD_Y * 2 + LABEL_BORDER * 2 // 55

    // 「您在这里」牌几何（与 YouAreHere 对齐：字 24、行高 34、内边距 横14/竖4、描边 2、与圆重叠 6）
    private const val HERE_TEXT = 24f
    private const val HERE_LINE = 34f
    private const val HERE_LABEL_HEIGHT = HERE_LINE + 4f * 2 + LABEL_BORDER * 2 // 46
    private const val HERE_HALO = 88f

    private const val COUNT_TEXT = 32f

    /**
     * 按当前标记数据生成全部需要的图片：每点位的状态图（选中只生成选中图）、聚合计数 2..封顶、
     * 「您在这里」。调用方（引擎）按 key 做增量注册，数据没变时同 key 不会重画之外的开销——
     * 本函数本身每次都重画，点位量级（几十个）下毫秒级；真正的注册增量在引擎侧。
     */
    fun buildAll(context: Context, data: MarkerData, pxPerUnit: Float, fontScale: Float): Map<String, Image> {
        val sans = font(context, R.font.zj_noto_sans_sc_400)
        val mono = font(context, R.font.zj_geist_mono_500, Typeface.MONOSPACE)
        val out = LinkedHashMap<String, Image>()
        fun put(name: String, key: String, bitmap: Bitmap) {
            out[name] = Image(name, key, bitmap)
        }
        for (item in data.items) {
            val customKey = item.customIcon?.let { "${it.path}:${it.lastModified()}" } ?: "-"
            val base = "${item.id}|${item.title}|${item.iconKey}|$customKey|$pxPerUnit|$fontScale"
            if (item.destination) {
                // 导航终点：终点圆点 + 细环（不画点位底板），锚点仍在下方尖角
                put(MarkerImages.destination(item.id), "d|$base", destination(pxPerUnit))
            } else if (item.selected) {
                // 底图已印名字的点位选中时也只换底板颜色，不再叠同名名称牌（名字只出现一次）
                val labeled = item.title.isNotEmpty() && !item.labelPrinted
                val name = MarkerImages.poiSelected(item.id, labeled)
                put(name, "s|$base|$labeled", plate(context, item, MapInk.selected.toArgb(), MarkerPlanner.MARKER_SELECTED, labeled, pxPerUnit, fontScale, sans))
            } else {
                val color = if (item.closed) MapInk.closed.toArgb() else MapInk.plate.toArgb()
                val plain = MarkerImages.poiNormal(item.id, item.closed, labeled = false)
                put(plain, "n|$base", plate(context, item, color, MarkerPlanner.MARKER, false, pxPerUnit, fontScale, sans))
                if (item.title.isNotEmpty() && !item.labelPrinted) {
                    val labeledName = MarkerImages.poiNormal(item.id, item.closed, labeled = true)
                    put(labeledName, "l|$base", plate(context, item, color, MarkerPlanner.MARKER, true, pxPerUnit, fontScale, sans))
                }
            }
        }
        val maxCount = min(data.items.size, MarkerImages.CLUSTER_CAP)
        for (n in 2..maxCount) {
            put(MarkerImages.cluster(n), "cluster|$n|$pxPerUnit|$fontScale", cluster(n.toString(), pxPerUnit, fontScale, mono))
        }
        if (data.items.size > MarkerImages.CLUSTER_CAP) {
            put(MarkerImages.CLUSTER_OVERFLOW, "cluster|overflow|$pxPerUnit|$fontScale", cluster("${MarkerImages.CLUSTER_CAP}+", pxPerUnit, fontScale, mono))
        }
        if (data.here != null) {
            put(MarkerImages.HERE, "here|${data.hereLabel}|$pxPerUnit|$fontScale", here(data.hereLabel, pxPerUnit, fontScale, sans))
        }
        return out
    }

    private fun font(context: Context, resId: Int, fallback: Typeface = Typeface.DEFAULT): Typeface =
        runCatching { context.resources.getFont(resId) }.getOrNull() ?: fallback

    private fun paint(typeface: Typeface, sizePx: Float, color: Int) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        this.typeface = typeface
        textSize = sizePx
        this.color = color
        textAlign = Paint.Align.LEFT
    }

    private fun bitmap(widthUnits: Float, heightUnits: Float, u: Float): Pair<Bitmap, Canvas> {
        val bmp = createBitmap(
            ceil(widthUnits * u).toInt().coerceAtLeast(1),
            ceil(heightUnits * u).toInt().coerceAtLeast(1),
        )
        return bmp to Canvas(bmp)
    }

    /** 下尖角（尖端指向确切位置）：与 MarkerPlate 的 Canvas 路径同形，白色，画在底板之下 */
    private fun tip(canvas: Canvas, centerX: Float, plate: Float, u: Float, color: Int) {
        val tip = MarkerPlanner.TIP
        val path = Path().apply {
            moveTo((centerX - tip) * u, (plate - 2) * u)
            lineTo(centerX * u, (plate + tip) * u)
            lineTo((centerX + tip) * u, (plate - 2) * u)
            close()
        }
        canvas.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color })
    }

    /** 点位标记：圆角方底板 + 白描边 + 图标；带牌时名称牌在右侧、左侧等宽留白使尖端仍居中 */
    private fun plate(
        context: Context,
        item: MarkerItem,
        color: Int,
        size: Float,
        labeled: Boolean,
        u: Float,
        fontScale: Float,
        sans: Typeface,
    ): Bitmap {
        val stroke = if (size > 60f) 4f else 3f
        val outerR = if (size > 60f) 18f else 14f
        val innerR = if (size > 60f) 14f else 11f
        val labelPaint = paint(sans, LABEL_TEXT * fontScale * u, MapInk.stroke.toArgb())
        val labelTextW = if (labeled) labelPaint.measureText(item.title) / u else 0f
        val labelW = labelTextW + LABEL_PAD_X * 2 + LABEL_BORDER * 2
        // 左侧留白 = 牌宽 + 间隔，使（留白 + 底板中心）恰在整图正中，icon-anchor=bottom 时尖端对准点位
        val padLeft = if (labeled) labelW + MarkerPlanner.LABEL_GAP else 0f
        val width = padLeft * 2 + size
        val (bmp, canvas) = bitmap(width, size + MarkerPlanner.TIP, u)
        val plateLeft = padLeft
        val centerX = plateLeft + size / 2
        tip(canvas, centerX, size, u, MapInk.stroke.toArgb())
        val fill = Paint(Paint.ANTI_ALIAS_FLAG)
        // 外框（白描边）与内底
        fill.color = MapInk.stroke.toArgb()
        canvas.drawRoundRect(RectF(plateLeft * u, 0f, (plateLeft + size) * u, size * u), outerR * u, outerR * u, fill)
        fill.color = color
        canvas.drawRoundRect(
            RectF((plateLeft + stroke) * u, stroke * u, (plateLeft + size - stroke) * u, (size - stroke) * u),
            innerR * u, innerR * u, fill,
        )
        // 图标（底板边长的 54%，与 MarkerPlate 一致）
        val iconSize = size * 0.54f
        val iconRect = RectF(
            (centerX - iconSize / 2) * u, ((size - iconSize) / 2) * u,
            (centerX + iconSize / 2) * u, ((size + iconSize) / 2) * u,
        )
        drawIcon(canvas, context, item, iconRect)
        if (labeled) {
            val labelLeft = plateLeft + size + MarkerPlanner.LABEL_GAP
            val labelTop = (size - LABEL_HEIGHT) / 2
            fill.color = MapInk.stroke.toArgb()
            canvas.drawRoundRect(
                RectF(labelLeft * u, labelTop * u, (labelLeft + labelW) * u, (labelTop + LABEL_HEIGHT) * u),
                12f * u, 12f * u, fill,
            )
            fill.color = color
            canvas.drawRoundRect(
                RectF(
                    (labelLeft + LABEL_BORDER) * u, (labelTop + LABEL_BORDER) * u,
                    (labelLeft + labelW - LABEL_BORDER) * u, (labelTop + LABEL_HEIGHT - LABEL_BORDER) * u,
                ),
                10f * u, 10f * u, fill,
            )
            val metrics = labelPaint.fontMetrics
            val baseline = (labelTop + LABEL_HEIGHT / 2) * u - (metrics.ascent + metrics.descent) / 2
            canvas.drawText(item.title, (labelLeft + LABEL_BORDER + LABEL_PAD_X) * u, baseline, labelPaint)
        }
        return bmp
    }

    /** 导航终点：朱砂圆点 + 细环 + 白描边，底部小尖角指向确切位置（与选中底板的锚点一致） */
    private fun destination(u: Float): Bitmap {
        val size = MarkerPlanner.MARKER_SELECTED
        val (bmp, canvas) = bitmap(size, size + MarkerPlanner.TIP, u)
        val cx = size / 2
        tip(canvas, cx, size, u, MapInk.stroke.toArgb())
        val fill = Paint(Paint.ANTI_ALIAS_FLAG)
        fill.color = MapInk.stroke.toArgb()
        canvas.drawCircle(cx * u, cx * u, 30f * u, fill)
        fill.color = MapInk.here.toArgb()
        fill.style = Paint.Style.STROKE
        fill.strokeWidth = 3f * u
        canvas.drawCircle(cx * u, cx * u, 26f * u, fill)
        fill.style = Paint.Style.FILL
        canvas.drawCircle(cx * u, cx * u, 14f * u, fill)
        return bmp
    }

    /** 聚合泡：白圈 + 底板色内圆 + 等宽计数（与 MarkerPlate 的 count 形态一致），带下尖角 */
    private fun cluster(text: String, u: Float, fontScale: Float, mono: Typeface): Bitmap {
        val size = MarkerPlanner.MARKER
        val stroke = 3f
        val (bmp, canvas) = bitmap(size, size + MarkerPlanner.TIP, u)
        tip(canvas, size / 2, size, u, MapInk.stroke.toArgb())
        val fill = Paint(Paint.ANTI_ALIAS_FLAG)
        fill.color = MapInk.stroke.toArgb()
        canvas.drawCircle(size / 2 * u, size / 2 * u, size / 2 * u, fill)
        fill.color = MapInk.plate.toArgb()
        canvas.drawCircle(size / 2 * u, size / 2 * u, (size / 2 - stroke) * u, fill)
        val textPaint = paint(mono, COUNT_TEXT * fontScale * u, MapInk.icon.toArgb())
        textPaint.textAlign = Paint.Align.CENTER
        val metrics = textPaint.fontMetrics
        val baseline = size / 2 * u - (metrics.ascent + metrics.descent) / 2
        canvas.drawText(text, size / 2 * u, baseline, textPaint)
        return bmp
    }

    /**
     * 「您在这里」：朱砂圆点（浅朱砂外圈 88、白描边、实心 40）+ 下方朱砂名称牌。
     * 上方留白使圆点中心恰在整图正中（icon-anchor=center 时圆点对准位置，名称牌垂在下方）。
     */
    private fun here(label: String, u: Float, fontScale: Float, sans: Typeface): Bitmap {
        val labelPaint = paint(sans, HERE_TEXT * fontScale * u, MapInk.stroke.toArgb())
        val labelW = labelPaint.measureText(label) / u + 14f * 2 + LABEL_BORDER * 2
        val width = maxOf(HERE_HALO, labelW)
        val topPad = HERE_LABEL_HEIGHT - 6f // 圆点中心落到整图正中的补偿（见函数头）
        val height = topPad + HERE_HALO + HERE_LABEL_HEIGHT - 6f
        val (bmp, canvas) = bitmap(width, height, u)
        val cx = width / 2
        val cy = topPad + HERE_HALO / 2
        val fill = Paint(Paint.ANTI_ALIAS_FLAG)
        fill.color = MapInk.hereHalo.toArgb()
        canvas.drawCircle(cx * u, cy * u, (HERE_HALO / 2) * u, fill)
        fill.color = MapInk.stroke.toArgb()
        canvas.drawCircle(cx * u, cy * u, 26f * u, fill)
        fill.color = MapInk.here.toArgb()
        canvas.drawCircle(cx * u, cy * u, 20f * u, fill)
        // 名称牌（与圆重叠 6）
        val labelLeft = cx - labelW / 2
        val labelTop = topPad + HERE_HALO - 6f
        fill.color = MapInk.stroke.toArgb()
        canvas.drawRoundRect(RectF(labelLeft * u, labelTop * u, (labelLeft + labelW) * u, (labelTop + HERE_LABEL_HEIGHT) * u), 10f * u, 10f * u, fill)
        fill.color = MapInk.here.toArgb()
        canvas.drawRoundRect(
            RectF(
                (labelLeft + LABEL_BORDER) * u, (labelTop + LABEL_BORDER) * u,
                (labelLeft + labelW - LABEL_BORDER) * u, (labelTop + HERE_LABEL_HEIGHT - LABEL_BORDER) * u,
            ),
            8f * u, 8f * u, fill,
        )
        labelPaint.textAlign = Paint.Align.CENTER
        val metrics = labelPaint.fontMetrics
        val baseline = (labelTop + HERE_LABEL_HEIGHT / 2) * u - (metrics.ascent + metrics.descent) / 2
        canvas.drawText(label, cx * u, baseline, labelPaint)
        return bmp
    }

    /** 图标：项目自定义位图（按单色剪影上色）优先，否则内置矢量图标着色——与 MarkerLayer 的 poiIconPainter 同规则 */
    private fun drawIcon(canvas: Canvas, context: Context, item: MarkerItem, rect: RectF) {
        val tint = MapInk.icon.toArgb()
        val custom = item.customIcon?.let { decodeCustom(it) }
        if (custom != null) {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
                colorFilter = PorterDuffColorFilter(tint, PorterDuff.Mode.SRC_IN)
            }
            val scale = min(rect.width() / custom.width, rect.height() / custom.height)
            val w = custom.width * scale
            val h = custom.height * scale
            val dst = RectF(rect.centerX() - w / 2, rect.centerY() - h / 2, rect.centerX() + w / 2, rect.centerY() + h / 2)
            canvas.drawBitmap(custom, null, dst, paint)
            return
        }
        val drawable = context.getDrawable(poiIcon(item.iconKey))?.mutate() ?: return
        drawable.setTint(tint)
        drawable.setBounds(rect.left.toInt(), rect.top.toInt(), rect.right.toInt(), rect.bottom.toInt())
        drawable.draw(canvas)
    }

    /** 自定义图标解码：走全 App 同一套采样（长边不超过 256，MarkerLayer.decodeIcon 同规则） */
    private fun decodeCustom(file: File): Bitmap? =
        runCatching { ImageStore.loadShrunk(file, MAP_ICON_MAX_EDGE) }.getOrNull()
}
