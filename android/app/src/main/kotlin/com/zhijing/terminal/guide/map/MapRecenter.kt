package com.zhijing.terminal.guide.map

import android.graphics.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.core.graphics.createBitmap
import com.zhijing.core.content.BasemapProjection
import com.zhijing.core.content.GuideContent
import com.zhijing.core.map.CameraView
import com.zhijing.core.map.MapViewport
import com.zhijing.core.map.ViewInsets
import com.zhijing.terminal.guide.GuideMode
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.guide.NavView
import com.zhijing.terminal.guide.reducedMotion
import com.zhijing.terminal.ui.theme.ZjEase
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.ceil
import kotlin.math.min

/**
 * 地图自动回中（终端体验设计 §5.3「地图默认视角与自动回中」）：
 * 手指最后一次碰地图后 [com.zhijing.core.customize.TerminalCustomization.idleRecenterSeconds] 秒无操作，
 * 相机用 600 ms 缓动回到默认视角；正在看点位详情或走「到这去」时改为把路线（或点位与您在这里）整段放进视野。
 * 动画中再碰立即中断；不改朝向。
 */
@Composable
fun MapRecenter(
    content: GuideContent,
    session: GuideSession,
    camera: MapCamera,
    nav: NavView?,
    insets: ViewInsets = ViewInsets.NONE,
) {
    val seconds = content.custom.idleRecenterSeconds
    val context = LocalContext.current
    LaunchedEffect(context) {
        val dm = context.resources.displayMetrics
        val shortPx = min(dm.widthPixels, dm.heightPixels).toDouble()
        val dpi = if (dm.widthPixels <= dm.heightPixels) dm.xdpi else dm.ydpi
        camera.shortSideMm = if (dpi > 1f) shortPx / dpi * 25.4 else null
    }
    // 底图边缘主色：留白处用它填，不出黑边
    LaunchedEffect(content.basemapFile) {
        camera.edgeColor = withContext(Dispatchers.IO) { runCatching { sampleEdgeColor(content) }.getOrNull() }
    }
    val navigating = session.mode == GuideMode.NAV && nav != null
    val detail = session.mode == GuideMode.DETAIL && session.selected != null
    val reduced = reducedMotion()
    LaunchedEffect(camera.lastTouchMs, seconds, session.mode, session.selectedId, nav?.reachable, navigating, content.mapKey) {
        if (seconds <= 0 || camera.lastTouchMs == 0L) return@LaunchedEffect
        delay(seconds * 1000L)
        if (camera.viewWidth <= 0) return@LaunchedEffect
        val target = when {
            // 导航回中：全程 + 起终点（连同印刷字缓冲区，见 MapViewport.fitAll），扣掉 NavPanel 遮挡区的同一套 insets
            navigating -> camera.fitCamera(content, nav!!.fitPoints(content), insets)
            // 点位详情：选中点位与「您在这里」一起放进可见区（insets 已扣掉详情栏 / 按钮列）
            detail -> camera.defaultView(content, listOfNotNull(session.selected?.let { it.x to it.y }, content.here), insets).camera
            // 首页：当前空间全部点位 + 印字缓冲区
            else -> camera.cleanView(content, emptyList(), insets).camera
        }
        if (target != null) {
            if (reduced) camera.place(target) else camera.recenter(target)
        }
    }
}

/** 地图区所有触摸（底图、点位、地图按钮）都先过这里：记时刻、打断回中动画；不消费事件 */
fun Modifier.trackMapTouches(camera: MapCamera, now: () -> Long = System::currentTimeMillis): Modifier =
    pointerInput(camera) {
        awaitPointerEventScope {
            while (true) {
                val e = awaitPointerEvent(PointerEventPass.Initial)
                if (e.changes.any { it.pressed }) camera.touched(now())
            }
        }
    }

/** Compose 后备渲染器的回中动画：逐帧按缓动插值写相机；目标被清空（触摸）就停 */
@Composable
fun AnimateCamera(camera: MapCamera) {
    LaunchedEffect(camera.animRevision) {
        val target = camera.animTarget ?: return@LaunchedEffect
        val from = CameraView(camera.cx, camera.cy, camera.scale)
        val start = withFrameNanos { it }
        while (true) {
            val now = withFrameNanos { it }
            if (camera.animTarget != target) return@LaunchedEffect
            val t = ((now - start) / 1_000_000.0 / MapViewport.RECENTER_ANIMATION_MS).coerceAtMost(1.0)
            // 与界面同一条 cubic-bezier(0.22, 1, 0.36, 1)，不做弹跳；减弱动效由调用方直接 place
            val v = MapViewport.interpolate(from, target, ZjEase.transform(t.toFloat()).toDouble())
            camera.cx = v.cx
            camera.cy = v.cy
            camera.scale = v.scale
            if (t >= 1.0) break
        }
        camera.finishAnimation(target)
    }
}

/** 读底图第 0 级（整图缩到 ≤ 512）的瓦片拼成一张小图，取四周一圈的主色 */
fun sampleEdgeColor(content: GuideContent): String? {
    val b = content.basemap
    val factor = (1 shl b.maxLevel.toInt()).toDouble()
    val w = ceil(b.width / factor).toInt().coerceAtLeast(1)
    val h = ceil(b.height / factor).toInt().coerceAtLeast(1)
    val ts = BasemapProjection.TILE_SIZE
    val source = TileSource(b, content.basemapFile)
    try {
        val bitmap = createBitmap(w, h)
        val canvas = Canvas(bitmap)
        var any = false
        for (ty in 0 until ceil(h / ts.toDouble()).toInt()) for (tx in 0 until ceil(w / ts.toDouble()).toInt()) {
            val tile = source.decodeRaw(0, tx, ty) ?: continue
            canvas.drawBitmap(tile, (tx * ts).toFloat(), (ty * ts).toFloat(), null)
            tile.recycle()
            any = true
        }
        if (!any) return null
        val px = IntArray(w * h)
        bitmap.getPixels(px, 0, w, 0, 0, w, h)
        bitmap.recycle()
        return MapViewport.edgeColor(px, w, h)
    } finally {
        source.close()
    }
}
