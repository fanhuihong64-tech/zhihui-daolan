package com.zhijing.terminal.guide

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import android.app.Activity
import android.content.pm.ActivityInfo
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import com.zhijing.core.customize.Standbys
import com.zhijing.core.customize.ThemeTone
import com.zhijing.core.design.TerminalScale
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.core.assist.AssistCenter
import com.zhijing.core.content.GuideContent
import com.zhijing.core.notice.RolloutNoticeCenter
import com.zhijing.core.notice.RolloutNoticeView
import com.zhijing.core.content.NarrationSelect
import com.zhijing.core.content.PhraseBoard
import com.zhijing.terminal.assist.AssistLayer
import com.zhijing.terminal.assist.AssistBarButton
import com.zhijing.terminal.assist.call.AssistCallHub
import com.zhijing.core.content.TakeawayLinks
import com.zhijing.core.generated.pkg.PackageDeviceOrientation
import com.zhijing.core.generated.protocol.DeviceUsageEventType
import com.zhijing.core.usage.UsageNarrationTracker
import com.zhijing.core.usage.UsageRecorder
import com.zhijing.terminal.standby.GuideStandbyMount
import com.zhijing.terminal.standby.LocalClockCalibrated
import com.zhijing.terminal.standby.LocalTerminalPerf
import com.zhijing.terminal.standby.StandbyPolicy
import com.zhijing.terminal.standby.StandbyWakeGate
import com.zhijing.terminal.standby.rememberTerminalPerfTier
import com.zhijing.terminal.ZhijingApplication
import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.delay

/** 内容热更新后，给下发提示条一点时间接手「已更新到」；超过这个时间还没提示才退回旧的轻提示 */
private const val ROLLOUT_HANDOVER_MS = 700L

/** 互动事件记录入口（数据统计）：GuideHost 提供，首页公告等子组件按需取用；截图测试等场景可为 null */
val LocalUsage = staticCompositionLocalOf<UsageRecorder?> { null }

/**
 * 导览宿主：持有会话与相机，跑闲置计时（无操作 60 秒回首页并清空、再 3 分钟进屏保，时长取内容包定制；有待机播放时按它的秒数进待机画面），并按终端定制套主题、品牌色、字体档与按键音，
 * 旁听所有按下事件记「有人」；屏保里的第一下只唤醒，不当作点击（终端体验设计 §3.2）。
 */
@Composable
fun GuideHost(
    content: GuideContent,
    takeaway: TakeawayLinks? = null,
    assist: AssistCenter? = null,
    usage: UsageRecorder? = null,
    notices: RolloutNoticeCenter? = null,
) {
    val context = LocalContext.current
    // 讲解播放器跟着导览界面走：离开详情、回首页（闲置清理）、进屏保都停；换语言时在放的那条换成新语种的音轨
    val narration = remember { ExoNarration(context) }
    DisposableEffect(Unit) { onDispose { narration.release() } }
    // 设备层给了屏幕方向（竖屏 / 横屏）就锁定；没给或 auto 跟随系统
    LaunchedEffect(content.orientation) {
        val activity = context as? Activity ?: return@LaunchedEffect
        when (content.orientation) {
            PackageDeviceOrientation.PORTRAIT -> activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
            PackageDeviceOrientation.LANDSCAPE -> activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            else -> Unit
        }
    }
    CompositionLocalProvider(LocalTakeaway provides takeaway, LocalUsage provides usage) {
        GuideHostBody(content, narration, assist, usage, notices)
    }
}

@Composable
private fun GuideHostBody(
    content: GuideContent,
    narration: NarrationPlayback,
    assist: AssistCenter?,
    usage: UsageRecorder? = null,
    notices: RolloutNoticeCenter? = null,
) {
    // 会话与相机按「地图身份」（空间 + 底图哈希）保留：新内容包只改了定制、点位或文字时不重建地图，
    // 游客正在看的东西也留着（终端体验设计 §12.3「收到新配置热更新」）；换了底图才整体重来。
    // 会话只在包的「默认空间」地图身份变化时重建（热更新换了底图）；切空间只重建相机，会话（搜索、语言、模式）留着。
    val session = remember(content.mapKey) { GuideSession(content, System.currentTimeMillis()) }
    val active = session.content
    val camera = remember(active.mapKey) { MapCamera(active.basemap.width.toDouble(), active.basemap.height.toDouble()) }
    // 性能档：开机一次，弱档关背景点缀与待机平移（见 standby/TerminalPerf）
    val perf = rememberTerminalPerfTier()
    // 现有校时状态（ServerClock）：还没对上服务器时间时按「时间不准」处理
    val context = LocalContext.current
    val clockCalibrated = (context.applicationContext as? ZhijingApplication)?.graph?.clock?.calibrated
    val reduced = reducedMotion()
    // 新长卷待机的唤醒闸门：第一下回首页，淡出 300 ms 里吃掉所有按压
    val standbyWake = remember { StandbyWakeGate() }
    LaunchedEffect(standbyWake.revision) {
        if (standbyWake.leaving) {
            delay(StandbyWakeGate.FADE_MS)
            standbyWake.finish()
        }
    }
    SideEffect { session.replaceContent(content) }
    // ── 数据统计埋点（规则在 :core 的 UsageRecorder / UsageNarrationTracker；这里只接线）──
    val narrationTracker = remember(usage) { usage?.let { UsageNarrationTracker(it) } }
    SideEffect {
        usage?.let {
            it.lang = session.lang
            it.releaseSeq = content.manifest.releaseSeq.toLong()
        }
    }
    LaunchedEffect(session.mode) {
        // 进待机/屏保 = 会话结束；离开待机后由第一次触摸开始（pointerInput 里调 touch）
        if (session.mode == GuideMode.ATTRACT) usage?.endSession(System.currentTimeMillis())
    }
    LaunchedEffect(session.mode, session.selectedId) {
        val id = session.selectedId
        if (session.mode == GuideMode.DETAIL && id != null) {
            usage?.record(DeviceUsageEventType.POI_OPENED, objectId = id)
        }
    }
    var prevLang by remember { mutableStateOf(session.lang) }
    LaunchedEffect(session.lang) {
        if (prevLang != session.lang) {
            usage?.languageChanged(prevLang, session.lang)
            prevLang = session.lang
        }
    }
    LaunchedEffect(session.navRevision) {
        if (session.navRevision > 0 && session.mode == GuideMode.NAV) {
            session.navStops.forEach { usage?.record(DeviceUsageEventType.ROUTE_GENERATED, objectId = it) }
        }
    }
    LaunchedEffect(session.takeawayOpen) {
        if (session.takeawayOpen) {
            usage?.record(
                DeviceUsageEventType.QR_HANDOFF,
                objectId = session.selectedId ?: session.navStops.firstOrNull(),
            )
        }
    }
    LaunchedEffect(narrationTracker) {
        if (narrationTracker == null) return@LaunchedEffect
        narration.state.collect { st ->
            narrationTracker.onState(st.key, st.playing, st.positionMs, st.ended, System.currentTimeMillis())
        }
    }
    // 装好新内容版本后屏上轻提示「已更新到 vN」（几秒自动消失、不挡操作）：内容哈希变了才算，第一次进导览不提示；
    // 改位覆盖只换设备层时序号不变、哈希变，同样提示当前序号
    var shownHash by remember { mutableStateOf(content.manifest.contentHash) }
    var updatedSeq by remember { mutableStateOf<Long?>(null) }
    LaunchedEffect(content.manifest.contentHash) {
        if (content.manifest.contentHash == shownHash) return@LaunchedEffect
        shownHash = content.manifest.contentHash
        val seq = content.manifest.releaseSeq.toLong()
        // 下发提示条正在报「已更新到 ZJ1.N」时不叠旧的「已更新到 vN」：等一下看提示条有没有接手
        delay(ROLLOUT_HANDOVER_MS)
        if (notices?.guest?.value != null) return@LaunchedEffect
        updatedSeq = seq
        delay(UpdateNoticeTiming.SHOW_MS)
        updatedSeq = null
    }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    // 求助「选原因页」的状态：顶栏里的求助按钮（GuideScreen 槽位）与求助层（AssistLayer）共用一份
    var assistChoosing by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(1_000)
            now = System.currentTimeMillis()
        }
    }
    val custom = content.custom
    val keySound = remember { KeySound() }
    DisposableEffect(Unit) { onDispose { keySound.release() } }
    // 待机播放（§12.4）：包里有能放的就用它代替地图漂移屏保；进入时刻按「从最后一次触摸算 standby.idleSeconds」，
    // 屏保等待 = 待机秒数 − 回首页秒数（最小 0）。缺文件的项已跳过，一项都放不了时为 null，退回原屏保
    val standby = remember(content) { Standbys.of(content.manifest, content.pkg.device, content.pois) { content.pkg.file(it).isFile } }
    // 老屏保优先：有待机播放（图片 / 视频轮播）或开了亮点轮播时，不用新长卷待机
    val newStandby = standby == null && !content.custom.attract.highlights
    val attractSeconds = when {
        standby != null -> maxOf(0, standby.idleSeconds - custom.idleHomeSeconds)
        custom.idleAttractSeconds > 0 -> custom.idleAttractSeconds
        else -> StandbyPolicy.DEFAULT_IDLE_SECONDS
    }
    val idle = if (session.mode == GuideMode.ATTRACT) {
        IdlePhase.Active
    } else {
        IdlePolicy.phase(now - session.lastTouchMs, custom.idleHomeSeconds, attractSeconds, session.isClean)
    }
    val atRest = session.mode == GuideMode.ATTRACT || (session.isClean && now - session.lastTouchMs >= GuideIdle.QUIET_MS)
    LaunchedEffect(atRest) { GuideIdle.set(atRest) }
    DisposableEffect(Unit) { onDispose { GuideIdle.set(true) } }
    LaunchedEffect(session.selectedId, session.mode) {
        // 讲解只在这个点位的详情页放，常用语只在常用语页放；离开、换点位、回首页（含闲置清理）、进屏保都停（规则在 :core NarrationSelect）
        val detailId = if (session.mode == GuideMode.DETAIL) session.selectedId else null
        if (NarrationSelect.shouldStop(narration.state.value.key, detailId, session.mode == GuideMode.PHRASES)) narration.stop()
        // 语音播报（无障碍默认或游客打开）：打开详情就自动放讲解
        val poi = (if (detailId != null) session.selected else null) ?: return@LaunchedEffect
        if (session.voice) content.audio(poi, session.lang)?.let { narration.play(it.file, NarrationSelect.key(poi.id, it.lang), it.durationMs) }
    }
    // 常用语页换了语言或方向：刚点的那条已不对应列表，在放的常用语停掉
    LaunchedEffect(session.lang, session.phraseDirection) {
        if (PhraseBoard.isPhraseKey(narration.state.value.key)) narration.stop()
        session.phraseSpokenId = null
    }
    LaunchedEffect(session.lang) {
        val poi = session.selected ?: return@LaunchedEffect
        val audio = content.audio(poi, session.lang)
        val next = NarrationPlayback.switchedKey(narration.state.value, poi.id, audio?.let { NarrationSelect.key(poi.id, it.lang) })
        when {
            next != null && audio != null -> narration.play(audio.file, next, audio.durationMs)
            audio == null && NarrationSelect.isFor(narration.state.value.key, poi.id) -> narration.stop()
        }
    }
    LaunchedEffect(idle) {
        when (idle) {
            IdlePhase.ResetHome -> session.resetToHome()
            IdlePhase.Attract -> session.enterAttract()
            else -> Unit
        }
    }
    // 主题按项目时区本地切换（每秒的 now 驱动，离线照常）；品牌色只换主操作；高对比与大字可由游客临时切换
    val tone = custom.themeAt(now)
    val colors = remember(tone, custom.brandColor, session.highContrast) {
        TerminalTokens.colorsFor(tone == ThemeTone.LIGHT, TerminalTokens.parseHex(custom.brandColor), session.highContrast)
    }
    val baseMetrics = LocalTerminalMetrics.current
    val baseDensity = LocalDensity.current
    val coefficient = TerminalScale.fontCoefficient(content.diagonalInches?.toFloat(), null, custom.fontMultiplier(session.largeText))
    CompositionLocalProvider(
        LocalTerminalColors provides colors,
        LocalTerminalMetrics provides baseMetrics.copy(fontCoefficient = coefficient),
        LocalDensity provides Density(baseDensity.density, coefficient * baseMetrics.systemFontScale),
        LocalTerminalPerf provides perf,
        LocalClockCalibrated provides clockCalibrated,
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .pointerInput(session, standbyWake, newStandby) {
                    awaitPointerEventScope {
                        while (true) {
                            val event = awaitPointerEvent(PointerEventPass.Initial)
                            if (event.type != PointerEventType.Press) continue
                            val t = System.currentTimeMillis()
                            now = t
                            usage?.touch(t)
                            // 新长卷待机：第一下只负责回首页；300 ms 淡出里所有按压都被吃掉
                            if (standbyWake.leaving) {
                                event.changes.forEach { it.consume() }
                                continue
                            }
                            if (session.mode == GuideMode.ATTRACT && newStandby) {
                                event.changes.forEach { it.consume() }
                                if (standbyWake.press()) session.touch(t)
                                continue
                            }
                            if (session.touch(t)) {
                                event.changes.forEach { it.consume() }
                            } else if (session.content.custom.keySound && !narration.state.value.playing) {
                                // 按键音：讲解播放时静音（终端体验设计 §10.5）
                                keySound.click()
                            }
                        }
                    }
                },
        ) {
            CompositionLocalProvider(LocalNarration provides narration) {
                // 导览界面在场时求助入口嵌顶栏（embeddedButton）；待机播放画面没有顶栏，求助层退回常驻按钮
                val guideSurface = session.mode != GuideMode.ATTRACT || standby == null
                GuideStandbyMount(
                    attracting = session.mode == GuideMode.ATTRACT,
                    standbyPlan = standby,
                    highlights = custom.attract.highlights,
                    content = content,
                    nowMs = now,
                    dark = tone == ThemeTone.DARK,
                    tier = perf,
                    reduceMotion = reduced,
                    home = {
                        GuideScreen(
                            active, session, camera, now, idle,
                            topBarAssist = if (assist != null) {
                                { AssistBarButton(session) { assistChoosing = true } }
                            } else {
                                null
                            },
                        )
                    },
                )
                // 现场求助：顶栏求助按钮与求助页（待机画面上由求助层自带常驻按钮）
                if (assist != null) {
                    AssistLayer(active, session, assist, assistChoosing, { assistChoosing = it }, embeddedButton = guideSurface)
                }
            }
            val s = GuideStrings.of(session.lang)
            // 下发提示条（B3-5）：下载中 / 已就绪 / 已更新。屏保页贴底，通话与讲解播放中缩成小圆点，不遮挡
            if (notices != null) {
                val guest by notices.guest.collectAsState()
                LaunchedEffect(guest) {
                    if (guest is RolloutNoticeView.Done) {
                        delay(RolloutNoticeCenter.DONE_HOLD_MS)
                        notices.tick()
                    }
                }
                val callState = AssistCallHub.current?.state?.collectAsState()?.value
                val narrationState by narration.state.collectAsState()
                val inCall = callState?.live == true
                RolloutNoticeLayer(
                    guest,
                    s,
                    attract = session.mode == GuideMode.ATTRACT,
                    compact = inCall || narrationState.playing,
                )
            }
            UpdateNotice(updatedSeq?.let { s.updatedTo(it) })
        }
    }
}
