package com.zhijing.terminal.guide

import android.os.SystemClock
import android.view.TextureView
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.NarrationSelect
import com.zhijing.core.content.PlaybackPlan
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.media.MediaLimits
import com.zhijing.core.media.StallWatchdog
import com.zhijing.core.media.VideoTrouble
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.terminal.media.VideoFailureGuard
import com.zhijing.terminal.media.VideoKit
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.TerminalType
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/** 一步要用到的本地文件（包里找不到文件的步骤在这里就丢掉，不留黑屏） */
data class PoiMediaStep(val step: PlaybackPlan.Step, val file: File, val poster: File?)

/**
 * 详情页顶部的图片视频轮播（内容包 v1.4，终端体验设计「点位图片视频播放」）。
 *
 * - 顺序、秒数、往下走的方式都来自 [PlaybackPlan.plan]（与后台、H5 同一套规则）；旧包没有编排时按封面 → 图集 → 视频。
 * - 图片按秒数切；视频用 Media3 ExoPlayer（MediaCodec 硬解，硬解失败自动换软解），播完下一项或循环本段。
 * - 手动翻页模式：不自动切，左右滑或点两侧箭头；自动模式也能滑，滑完从这一项重新计时。
 * - 声音：视频静音的不出声；「播视频时暂停讲解」——这段开始时讲解在放就先停，离开这段再接着放；
 *   「讲解时视频静音」——讲解在放时视频音量为 0。游客在视频中途自己点了讲解，视频让声（静音），不抢。
 * - 播放器只在有视频步骤时创建；离开详情（含闲置回首页、进屏保）即释放；应用退到后台时暂停。
 *
 * 一项都没有时返回 false，调用方用底图裁切兜底。
 */
@Composable
fun PoiMediaCarousel(content: GuideContent, poi: PackagePoi, lang: String, modifier: Modifier = Modifier): Boolean {
    val steps = remember(content, poi.id, lang) {
        PlaybackPlan.plan(content.chain(lang), poi, lang).let { plan ->
            plan.mode to plan.steps.mapNotNull { st ->
                val f = content.pkg.file(st.file).takeIf { it.isFile } ?: return@mapNotNull null
                PoiMediaStep(st, f, st.posterFile?.let(content.pkg::file)?.takeIf { it.isFile })
            }
        }
    }
    val (mode, list) = steps
    if (list.isEmpty()) return false
    PoiMediaPager(poi.id, mode, list, lang, modifier)
    return true
}

@Composable
private fun PoiMediaPager(poiId: String, mode: PlaybackPlan.Mode, steps: List<PoiMediaStep>, lang: String, modifier: Modifier) {
    val c = LocalTerminalColors.current
    val labels = MediaLabels.of(lang)
    var index by remember(poiId, steps) { mutableIntStateOf(0) }
    /** 同一项重播（只有一项且播完时）用它重新触发 */
    var replay by remember(poiId, steps) { mutableIntStateOf(0) }
    val current = steps[index.coerceIn(0, steps.lastIndex)]
    fun go(delta: Int) {
        if (steps.size == 1) {
            replay++
        } else {
            index = (index + delta).mod(steps.size)
        }
    }

    // 图片按秒数自动切（手动模式不切）
    LaunchedEffect(poiId, index, replay, mode) {
        val st = current.step
        if (st.kind == PlaybackPlan.Kind.IMAGE && st.advance == PlaybackPlan.Advance.TIMER && steps.size > 1) {
            delay(st.durationMs ?: PlaybackPlan.DEFAULT_IMAGE_MS)
            go(1)
        }
    }

    var dragX by remember { mutableFloatStateOf(0f) }
    Box(
        modifier
            .clipToBounds()
            .background(c.surfaceRaised)
            .pointerInput(steps.size) {
                if (steps.size < 2) return@pointerInput
                detectHorizontalDragGestures(
                    onDragStart = { dragX = 0f },
                    onDragEnd = {
                        if (dragX < -80f) go(1) else if (dragX > 80f) go(-1)
                        dragX = 0f
                    },
                    onDragCancel = { dragX = 0f },
                    onHorizontalDrag = { _, dx -> dragX += dx },
                )
            },
    ) {
        if (current.step.kind == PlaybackPlan.Kind.IMAGE) {
            PoiImage(current.file, Modifier.fillMaxSize(), crossfade = true)
        }
        // 视频层常驻（有视频步骤时）：换项不重建播放器，切到图片时停住并隐藏
        if (steps.any { it.step.kind == PlaybackPlan.Kind.VIDEO }) {
            PoiVideoLayer(
                current = current.takeIf { it.step.kind == PlaybackPlan.Kind.VIDEO },
                token = "$index|$replay",
                autoAdvance = mode == PlaybackPlan.Mode.AUTO,
                hasNext = steps.size > 1,
                onEnded = { go(1) },
                modifier = Modifier.fillMaxSize(),
            )
        }

        val caption = current.step.caption
        if (caption != null) {
            Box(
                Modifier
                    .align(Alignment.BottomStart)
                    .padding(start = 20.dp, bottom = 20.dp, end = if (steps.size > 1) 140.dp else 20.dp)
                    .clip(RoundedCornerShape(TerminalTokens.Radius.tag))
                    .background(c.surfacePanel.copy(alpha = 0.92f))
                    .padding(horizontal = 16.dp, vertical = 8.dp),
            ) { Txt(caption, TerminalType.label, c.textPrimary, maxLines = 2) }
        }
        if (steps.size > 1) {
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .padding(20.dp)
                    .clip(RoundedCornerShape(TerminalTokens.Radius.tag))
                    .background(c.surfacePanel.copy(alpha = 0.92f))
                    .padding(horizontal = 14.dp, vertical = 6.dp),
            ) { Txt("${index + 1} / ${steps.size}", TerminalType.monoLabel, c.textSecondary) }
        }
        // 手动翻页：两侧 96 触控箭头（自动模式只靠滑动，画面保持干净）
        if (mode == PlaybackPlan.Mode.MANUAL && steps.size > 1) {
            Row(
                Modifier
                    .align(Alignment.Center)
                    .padding(horizontal = 16.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                PageArrow(labels.previous, flip = true) { go(-1) }
                Box(Modifier.weight(1f))
                PageArrow(labels.next, flip = false) { go(1) }
            }
        }
    }
}

@Composable
private fun PageArrow(description: String, flip: Boolean, onClick: () -> Unit) {
    val c = LocalTerminalColors.current
    ZjButton(
        ZjButtonVariant.Secondary,
        onClick,
        Modifier
            .size(TerminalTokens.Touch.regular)
            .semantics { contentDescription = description },
        height = TerminalTokens.Touch.regular,
        horizontalPadding = 0.dp,
        contentSpacing = 0.dp,
    ) {
        Glyph(GuideGlyph.CHEVRON, 40.dp, c.textPrimary, if (flip) Modifier.rotate(180f) else Modifier)
    }
}

/**
 * 视频层：一个 ExoPlayer + TextureView（圆角裁切需要 TextureView）。画面按容器裁切填满，和图片一致；
 * 第一帧出来前先显示封面帧。[current] 为 null 时停播并隐藏（轮到图片）。
 *
 * 失败兜底：解不开（文件坏、格式不支持）或自己卡住超过 [MediaLimits.STALL_TIMEOUT_MS] 时记一条日志，
 * 自动轮播且 [hasNext] 时跳下一项，否则停在海报上——不黑屏、不卡死、不弹系统错误框。
 */
@Composable
private fun PoiVideoLayer(
    current: PoiMediaStep?,
    token: String,
    autoAdvance: Boolean,
    hasNext: Boolean,
    onEnded: () -> Unit,
    modifier: Modifier,
) {
    if (LocalInspectionMode.current) {
        current?.poster?.let { PoiImage(it, modifier) }
        return
    }
    val context = LocalContext.current
    val narration = LocalNarration.current
    val idleNarration = remember { MutableStateFlow(NarrationState()) }
    val narrationState by (narration?.state ?: idleNarration).collectAsState()
    val ended by rememberUpdatedState(onEnded)
    // 只有「播完下一项」才往下走；手动模式播完停在最后一帧，循环由播放器自己重播
    val autoNext by rememberUpdatedState(current?.step?.advance == PlaybackPlan.Advance.VIDEO_END)
    // 监听器只挂一次；日志里的片名要读当前这一项，不能是第一项
    val currentName by rememberUpdatedState(current?.file?.name ?: "video")
    var aspect by remember { mutableStateOf<Float?>(null) }
    var firstFrame by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    // 轮播整个撤掉的标记（不参与重组，所以不用 State）
    val leaving = remember { AtomicBoolean(false) }

    val guard = remember(autoAdvance, hasNext, token) {
        VideoFailureGuard(
            autoAdvance = autoAdvance,
            hasNext = hasNext,
            onNext = { ended() },
            onPoster = { failed = true },
        )
    }
    val guardNow by rememberUpdatedState(guard)

    val player = remember {
        VideoKit.create(context).apply {
            setAudioAttributes(
                AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(),
                false,
            )
        }
    }
    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED && autoNext) ended()
            }

            override fun onRenderedFirstFrame() {
                firstFrame = true
            }

            override fun onVideoSizeChanged(videoSize: VideoSize) {
                if (videoSize.width > 0 && videoSize.height > 0) {
                    aspect = videoSize.width * videoSize.pixelWidthHeightRatio / videoSize.height
                }
            }

            // 解不开（文件坏了、格式不支持）：自动模式跳下一项，手动模式停在封面
            override fun onPlayerError(error: PlaybackException) {
                guardNow.trouble(VideoTrouble.DECODE_ERROR, "$currentName: ${error.errorCodeName}")
            }
        }
        player.addListener(listener)
        onDispose {
            player.removeListener(listener)
            VideoKit.release(player)
        }
    }

    // 退到后台暂停，回来接着放
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, player) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE -> player.pause()
                Lifecycle.Event.ON_RESUME -> if (player.mediaItemCount > 0 && player.playbackState != Player.STATE_ENDED) player.play()
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }

    // 换项：装载新视频；轮到图片时停住
    DisposableEffect(current?.file, token) {
        var pausedNarrationKey: String? = null
        failed = false
        if (current == null) {
            player.stop()
            player.clearMediaItems()
        } else {
            firstFrame = false
            aspect = null
            val st = current.step
            player.repeatMode = if (st.advance == PlaybackPlan.Advance.LOOP) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
            player.setMediaItem(MediaItem.fromUri(android.net.Uri.fromFile(current.file)))
            player.prepare()
            player.play()
            // 播这段时暂停讲解：讲解在放就先停，记下是谁的讲解，这段换下后再接着放（与常用语共用播放器，规则在 :core NarrationSelect）
            val n = narration?.state?.value
            if (n != null && NarrationSelect.pauseForVideo(n.key, n.playing, st.pauseNarration)) {
                narration.toggle()
                pausedNarrationKey = n.key
            }
        }
        onDispose {
            val now = narration?.state?.value ?: return@onDispose
            // 整个轮播撤掉（离开详情、回首页、进屏保）时不接着放：GuideHost 按停止规则停掉讲解，免得先响一下再停
            if (NarrationSelect.resumeAfterVideo(pausedNarrationKey, now.key, now.playing, now.ended, leaving.get())) narration.toggle()
        }
    }
    // 声明在换项效果之后：撤掉时先于它执行（Compose 按声明的倒序释放），换项效果据此分辨「换下一项」与「离开详情」
    DisposableEffect(player) { onDispose { leaving.set(true) } }

    // 卡住看门狗：播着（含缓冲）但位置 STALL_TIMEOUT_MS 没动就记一笔并换下一项 / 停海报
    LaunchedEffect(player, current?.file, token) {
        val watchdog = StallWatchdog()
        watchdog.reset(SystemClock.elapsedRealtime())
        while (true) {
            delay(MediaLimits.STALL_POLL_MS)
            val now = SystemClock.elapsedRealtime()
            // 退到后台被 pause 时 playWhenReady 为 false，不算卡住
            val live = current != null && player.playWhenReady &&
                (player.playbackState == Player.STATE_READY || player.playbackState == Player.STATE_BUFFERING)
            if (!live) {
                watchdog.reset(now)
                continue
            }
            if (watchdog.tick(player.currentPosition, now)) {
                guardNow.trouble(VideoTrouble.STALL, currentName)
                watchdog.reset(now)
            }
        }
    }

    // 音量：视频本身静音 → 0；讲解在放且这段要让声 → 0；否则 1
    val st = current?.step
    val volume = when {
        st == null || st.muted -> 0f
        narrationState.playing && (st.muteWhileNarrating || st.pauseNarration) -> 0f
        else -> 1f
    }
    LaunchedEffect(volume, player) { player.volume = volume }

    if (current == null) return
    BoxWithConstraints(modifier.clipToBounds(), contentAlignment = Alignment.Center) {
        val a = aspect
        val viewModifier = if (a == null) {
            Modifier.fillMaxSize()
        } else {
            val box = maxWidth / maxHeight
            if (box > a) Modifier.requiredSize(maxWidth, maxWidth / a) else Modifier.requiredSize(maxHeight * a, maxHeight)
        }
        AndroidView(
            factory = { ctx -> TextureView(ctx).also(player::setVideoTextureView) },
            modifier = viewModifier,
        )
        if (!firstFrame || failed) VideoPoster(current.poster, Modifier.fillMaxSize())
    }
}

/** 轮播自己的两句无障碍文案（不往共用的 GuideStrings 里加，免得和别的分支冲突） */
private data class MediaLabels(val previous: String, val next: String) {
    companion object {
        fun of(lang: String): MediaLabels = when (lang.substringBefore('-')) {
            "zh" -> MediaLabels("上一项", "下一项")
            "ja" -> MediaLabels("前へ", "次へ")
            "ko" -> MediaLabels("이전", "다음")
            else -> MediaLabels("Previous", "Next")
        }
    }
}
