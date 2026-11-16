package com.zhijing.terminal.guide

import android.net.Uri
import android.os.SystemClock
import android.view.TextureView
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import com.zhijing.core.content.GuideContent
import com.zhijing.core.customize.StandbyPlan
import com.zhijing.core.customize.StandbySlide
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.media.MediaLimits
import com.zhijing.core.media.StallWatchdog
import com.zhijing.core.media.VideoTrouble
import com.zhijing.terminal.media.VideoFailureGuard
import com.zhijing.terminal.media.VideoKit
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjMono
import kotlinx.coroutines.delay
import java.io.File

/** 待机画面之间的交叉淡入（比界面动效慢，远看不跳） */
private const val STANDBY_FADE_MS = 600

/**
 * 无人待机播放（终端体验设计 §12.4）：按项目时区取此刻那组，图片 / 点位亮点按秒停留、视频播完换下一个，淡入切换。
 * 左上项目 Logo（深色主题用深底版，缺了用另一种）、右上时钟；底部说明文字（没写用项目名）与「触摸屏幕开始导览」。
 * 一摸就回首页：触摸由导览宿主统一处理（屏保里的第一下只唤醒）。
 */
@Composable
fun StandbyScreen(content: GuideContent, plan: StandbyPlan, nowMs: Long, dark: Boolean) {
    val c = LocalTerminalColors.current
    val ui = content.uiDefaultLanguage
    // 时段按分钟判断：换了一组就从头放
    val minute = nowMs / 60_000
    val slides = remember(plan, minute) { plan.slidesAt(nowMs) }
    var tick by remember(slides) { mutableIntStateOf(0) }
    val index = if (slides.isEmpty()) 0 else tick % slides.size
    val current = slides.getOrNull(index)
    val advance = { tick += 1 }
    LaunchedEffect(slides, tick) {
        val s = current ?: return@LaunchedEffect
        // 视频由播放结束回调换下一个；有上限时到点也换
        val wait = s.durationMs ?: return@LaunchedEffect
        delay(wait)
        tick += 1
    }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        AnimatedContent(
            targetState = tick to current,
            transitionSpec = {
                val fade = targetState.second?.fade == true
                if (fade) {
                    fadeIn(tween(STANDBY_FADE_MS)) togetherWith fadeOut(tween(STANDBY_FADE_MS))
                } else {
                    EnterTransition.None togetherWith ExitTransition.None
                }
            },
            contentKey = { it.first },
            label = "standby",
            modifier = Modifier.fillMaxSize(),
        ) { (_, slide) ->
            when (slide) {
                is StandbySlide.Image -> StandbyImage(content.pkg.file(slide.file))
                is StandbySlide.Video -> StandbyVideo(
                    content.pkg.file(slide.file),
                    slide.posterFile?.let(content.pkg::file),
                    onEnd = advance,
                    hasNext = slides.size > 1,
                )
                is StandbySlide.Poi -> {
                    val poi = content.pois.firstOrNull { it.id == slide.poiId }
                    Box(Modifier.fillMaxSize()) {
                        StandbyImage(content.pkg.file(slide.coverFile))
                        if (poi != null) {
                            Txt(
                                content.title(poi, ui).text,
                                TerminalType.title,
                                c.textPrimary,
                                maxLines = 1,
                                modifier = Modifier
                                    .align(Alignment.TopCenter)
                                    .padding(top = 200.dp)
                                    .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
                                    .background(c.surfacePage.copy(alpha = 0.88f))
                                    .padding(horizontal = 32.dp, vertical = 12.dp),
                            )
                        }
                    }
                }
                null -> Unit
            }
        }
        content.brandLogoFile(dark, topbar = false)?.let { logo ->
            StandbyLogo(
                logo,
                Modifier
                    .align(Alignment.TopStart)
                    .padding(LocalTerminalMetrics.current.edge)
                    .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
                    .background(c.surfacePage.copy(alpha = 0.88f))
                    .padding(horizontal = 24.dp, vertical = 12.dp),
            )
        }
        Txt(
            clock(nowMs, content.manifest.timeZone),
            TerminalType.display.copy(fontFamily = ZjMono),
            c.textPrimary,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(LocalTerminalMetrics.current.edge)
                .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
                .background(c.surfacePage.copy(alpha = 0.88f))
                .padding(horizontal = 32.dp, vertical = 12.dp),
        )
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .background(c.surfacePage.copy(alpha = 0.92f))
                .padding(horizontal = 64.dp, vertical = 48.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            StandbyNoticeBanner(content, nowMs, ui)
            Txt(plan.caption ?: content.projectName(ui), TerminalType.title, c.textPrimary, maxLines = 2)
            // 品牌欢迎语（后台「项目品牌」里填的）：没填就不占位
            content.welcome(ui)?.let { Txt(it, TerminalType.body, c.textSecondary, maxLines = 2) }
            Txt(GuideStrings.of(ui).touchToStart, TerminalType.label, c.textMuted)
        }
    }
}

/** 整屏图片（按屏幕像素采样、IO 线程解码，裁切填满）；解不开时是一块平的面（不画破图标、不写字） */
@Composable
private fun StandbyImage(file: File) {
    ZjImage(file, Modifier.fillMaxSize())
}

/**
 * 视频：Media3 ExoPlayer 静音播放（缓冲上限按弱盒子定，硬解失败自动回落软解）、TextureView 渲染（能和 Compose 一起淡入淡出）；
 * 第一帧出来之前盖着封面帧。播完、出错、卡住都换下一项；只剩这一项时停在海报上，不卡死、不弹错误框。
 */
@Composable
private fun StandbyVideo(file: File, poster: File?, onEnd: () -> Unit, hasNext: Boolean) {
    val context = LocalContext.current
    val end by rememberUpdatedState(onEnd)
    var firstFrame by remember(file) { mutableStateOf(false) }
    var failed by remember(file) { mutableStateOf(false) }
    // 全 App 唯一播放位：建的同时把旧的一路收掉（见 VideoKit / SingleVideoSlot）
    val player = remember(file) {
        VideoKit.create(context).apply {
            volume = 0f
            repeatMode = Player.REPEAT_MODE_OFF
        }
    }
    val guard = remember(file, hasNext) {
        VideoFailureGuard(
            autoAdvance = true,
            hasNext = hasNext,
            onNext = { end() },
            onPoster = { failed = true },
        )
    }
    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onRenderedFirstFrame() {
                firstFrame = true
            }

            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED) end()
            }

            override fun onPlayerError(error: PlaybackException) {
                guard.trouble(VideoTrouble.DECODE_ERROR, "${file.name}: ${error.errorCodeName}")
            }
        }
        player.addListener(listener)
        player.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
        player.prepare()
        player.play()
        onDispose {
            player.removeListener(listener)
            VideoKit.release(player)
        }
    }
    // 卡住看门狗：播着（含缓冲）但位置 STALL_TIMEOUT_MS 没动就换下一项
    LaunchedEffect(player, file) {
        val watchdog = StallWatchdog()
        watchdog.reset(SystemClock.elapsedRealtime())
        while (true) {
            delay(MediaLimits.STALL_POLL_MS)
            val now = SystemClock.elapsedRealtime()
            val live = player.playWhenReady &&
                (player.playbackState == Player.STATE_READY || player.playbackState == Player.STATE_BUFFERING)
            if (!live) {
                watchdog.reset(now)
                continue
            }
            if (watchdog.tick(player.currentPosition, now)) {
                guard.trouble(VideoTrouble.STALL, file.name)
                watchdog.reset(now)
            }
        }
    }
    Box(Modifier.fillMaxSize()) {
        AndroidView(
            factory = { ctx -> TextureView(ctx).also(player::setVideoTextureView) },
            onRelease = { player.clearVideoTextureView(it) },
            modifier = Modifier.fillMaxSize(),
        )
        if (!firstFrame || failed) VideoPoster(poster, Modifier.fillMaxSize())
    }
}
