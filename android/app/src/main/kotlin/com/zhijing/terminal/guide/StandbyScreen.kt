package com.zhijing.terminal.guide

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import android.view.TextureView
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import com.zhijing.core.content.GuideContent
import com.zhijing.core.customize.Brands
import com.zhijing.core.customize.StandbyPlan
import com.zhijing.core.customize.StandbySlide
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjMono
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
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
                is StandbySlide.Video -> StandbyVideo(content.pkg.file(slide.file), slide.posterFile?.let(content.pkg::file), onEnd = advance)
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
        Brands.logoFor(content.manifest.brand, dark)?.let { logo ->
            StandbyLogo(
                content.pkg.file(logo.screensaverFile),
                Modifier
                    .align(Alignment.TopStart)
                    .padding(TerminalTokens.Safe.edge)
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
                .padding(TerminalTokens.Safe.edge)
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
            Txt(GuideStrings.of(ui).touchToStart, TerminalType.body, c.textSecondary)
        }
    }
}

@Composable
private fun rememberBitmap(file: File?): ImageBitmap? {
    val bitmap by produceState<ImageBitmap?>(null, file) {
        value = file?.let { f ->
            withContext(Dispatchers.IO) { runCatching { BitmapFactory.decodeFile(f.path)?.asImageBitmap() }.getOrNull() }
        }
    }
    return bitmap
}

/** 整屏图片（裁切填满）；解不开时只留黑底 */
@Composable
private fun StandbyImage(file: File) {
    val bitmap = rememberBitmap(file)
    if (bitmap != null) Image(bitmap, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
}

@Composable
private fun StandbyLogo(file: File, modifier: Modifier) {
    val bitmap = rememberBitmap(file) ?: return
    Box(modifier) {
        Image(bitmap, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.heightIn(max = 96.dp).widthIn(max = 420.dp))
    }
}

/**
 * 视频：Media3 ExoPlayer 静音播放（MediaCodec 硬解，解不了时允许回落别的解码器）、TextureView 渲染（能和 Compose 一起淡入淡出）；
 * 第一帧出来之前盖着封面帧。播完或出错都换下一项，不卡在一个坏文件上。
 */
@OptIn(UnstableApi::class)
@Composable
private fun StandbyVideo(file: File, poster: File?, onEnd: () -> Unit) {
    val context = LocalContext.current
    val end by rememberUpdatedState(onEnd)
    var firstFrame by remember(file) { mutableStateOf(false) }
    val player = remember(file) { standbyPlayer(context, file) }
    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onRenderedFirstFrame() {
                firstFrame = true
            }

            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED) end()
            }

            override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                end()
            }
        }
        player.addListener(listener)
        player.prepare()
        player.play()
        onDispose {
            player.removeListener(listener)
            player.release()
        }
    }
    Box(Modifier.fillMaxSize()) {
        AndroidView(
            factory = { ctx -> TextureView(ctx).also(player::setVideoTextureView) },
            onRelease = { player.clearVideoTextureView(it) },
            modifier = Modifier.fillMaxSize(),
        )
        if (!firstFrame && poster != null) StandbyImage(poster)
    }
}

@OptIn(UnstableApi::class)
private fun standbyPlayer(context: Context, file: File): ExoPlayer {
    val renderers = DefaultRenderersFactory(context.applicationContext).setEnableDecoderFallback(true)
    return ExoPlayer.Builder(context.applicationContext, renderers).build().apply {
        volume = 0f
        repeatMode = Player.REPEAT_MODE_OFF
        setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
    }
}
