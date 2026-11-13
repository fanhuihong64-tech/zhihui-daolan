package com.zhijing.terminal.guide

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.PhraseBoard
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.TerminalType
import kotlinx.coroutines.flow.MutableStateFlow

/**
 * 终端「对话」最小版（多语言与语音 §6.4 无模型降级）：只用内容包 phrases.json，按分类列短语，点一句就大字显示并朗读。
 *
 * - 顶部：标题 + 方向切换「游客说 / 工作人员说」（游客语种不是默认语种时，按钮下方加一行默认语种，工作人员也看得懂）+ 关闭；
 * - 刚点的那一句：说明给谁看、大字（朗读语种）、小字（列表语种原文）、播放 / 暂停；这一句没有该语种的本地音频时不播，写明「请看屏幕」；
 * - 分类标签 + 短语列表（栏内滚动）。
 * 音频只放内容包里的本地文件（断网照常），与讲解共用一个播放器；离开本页、闲置回首页都停（GuideHost 按 NarrationSelect.shouldStop）。
 * 选中态用中性反色，不用朱砂（朱砂只给主操作与关键数字）。
 */
@Composable
fun PhrasePanel(content: GuideContent, session: GuideSession, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val lang = session.lang
    val s = GuideStrings.of(lang).phrases
    val default = content.defaultLanguage
    val direction = session.phraseDirection
    val sections = remember(content, direction, lang) { content.phraseSections(direction, lang) }
    val current = sections.firstOrNull { it.key == session.phraseCategory } ?: sections.firstOrNull()
    val phrase = session.phraseSpokenId?.let { id -> content.phrasebook?.phrases?.firstOrNull { it.id == id } }
    val spoken = phrase?.let { content.phraseSpeak(it, direction, lang) }
    val player = LocalNarration.current
    Column(modifier.padding(LocalTerminalMetrics.current.edge)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Txt(s.title, TerminalType.title, c.textPrimary, maxLines = 1)
                Txt(s.hint, TerminalType.label, c.textMuted, maxLines = 1)
            }
            Spacer(Modifier.width(16.dp))
            Pressable({ session.closePhrases() }, Modifier.size(TerminalTokens.Touch.primary), description = s.close) {
                Glyph(GuideGlyph.CLOSE, 40.dp, c.textPrimary)
            }
        }
        Spacer(Modifier.height(20.dp))
        DirectionSwitch(direction, lang, default) { session.switchPhraseDirection(it) }
        if (spoken != null) {
            Spacer(Modifier.height(20.dp))
            SpokenCard(content, spoken, direction, lang)
        }
        Spacer(Modifier.height(20.dp))
        if (sections.size > 1) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                for (sec in sections) {
                    val on = sec.key == current?.key
                    Pressable(
                        onClick = { session.phraseCategory = sec.key },
                        modifier = Modifier.height(TerminalTokens.Touch.regular),
                        fill = if (on) c.inverseFill else c.surfaceRaised,
                        border = false,
                        description = sec.name?.text ?: sec.key,
                    ) {
                        Box(Modifier.padding(horizontal = 28.dp), contentAlignment = Alignment.Center) {
                            Txt(sec.name?.text ?: sec.key, TerminalType.item, if (on) c.inverseOnFill else c.textPrimary, maxLines = 1)
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
        }
        Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState())) {
            val items = current?.items.orEmpty()
            for ((i, item) in items.withIndex()) {
                if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(c.lineHairline))
                val on = item.phrase.id == session.phraseSpokenId
                Pressable(
                    onClick = {
                        session.phraseSpokenId = item.phrase.id
                        val said = content.phraseSpeak(item.phrase, direction, lang)
                        val audio = said?.audio
                        val p = player
                        if (p != null) {
                            if (audio != null) p.play(content.localFile(audio.ref), said.key!!, audio.ref.durationMs) else p.stop()
                        }
                    },
                    modifier = Modifier.fillMaxWidth().heightIn(min = TerminalTokens.Touch.regular),
                    fill = if (on) c.surfaceRaised else Color.Transparent,
                    border = false,
                    description = item.label.text,
                ) {
                    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 16.dp)) {
                        Txt(item.label.text, TerminalType.item, c.textPrimary, maxLines = 2)
                        if (item.label.fallback) {
                            Txt(
                                GuideStrings.of(lang).missingLang(GuideStrings.languageName(PhraseBoard.listLang(direction, lang, default), lang)),
                                TerminalType.label,
                                c.textMuted,
                                maxLines = 1,
                            )
                        }
                    }
                }
            }
        }
    }
}

/** 方向切换：两段，选中段中性反色；游客语种不是默认语种时每段下方再写一行默认语种（给工作人员看） */
@Composable
private fun DirectionSwitch(direction: PhraseBoard.Direction, lang: String, default: String, onPick: (PhraseBoard.Direction) -> Unit) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(lang).phrases
    val d = GuideStrings.of(default).phrases
    val bilingual = GuideStrings.of(lang) !== GuideStrings.of(default)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(TerminalTokens.Radius.control))
            .background(c.surfaceRaised)
            .padding(6.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        for ((dir, label, sub) in listOf(
            Triple(PhraseBoard.Direction.VISITOR, s.visitor, d.visitor),
            Triple(PhraseBoard.Direction.STAFF, s.staff, d.staff),
        )) {
            val on = dir == direction
            Pressable(
                onClick = { onPick(dir) },
                modifier = Modifier.weight(1f).heightIn(min = TerminalTokens.Touch.regular),
                fill = if (on) c.inverseFill else Color.Transparent,
                radius = 16.dp,
                border = false,
                description = label,
            ) {
                Column(Modifier.padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Txt(label, TerminalType.item, if (on) c.inverseOnFill else c.textSecondary, maxLines = 1)
                    if (bilingual) Txt(sub, TerminalType.label, if (on) c.inverseOnFill else c.textMuted, maxLines = 1)
                }
            }
        }
    }
}

/** 刚点的那一句：给谁看 + 大字 + 原文小字 + 播放 / 暂停（没有本地音频时写明请看屏幕） */
@Composable
private fun SpokenCard(content: GuideContent, spoken: PhraseBoard.Spoken, direction: PhraseBoard.Direction, lang: String) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(lang).phrases
    val player = LocalNarration.current
    val idle = remember { MutableStateFlow(NarrationState()) }
    val state by (player?.state ?: idle).collectAsState()
    val key = spoken.key
    val mine = key != null && state.key == key
    val playing = mine && state.playing
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
            .background(c.surfaceRaised)
            .padding(horizontal = 28.dp, vertical = 24.dp),
    ) {
        Txt(if (direction == PhraseBoard.Direction.VISITOR) s.forStaff else s.forVisitor, TerminalType.label, c.textMuted, maxLines = 1)
        Spacer(Modifier.height(8.dp))
        Txt(spoken.spoken.text, TerminalType.display, c.textPrimary, maxLines = 3)
        spoken.confirm?.let {
            Spacer(Modifier.height(8.dp))
            Txt(it.text, TerminalType.body, c.textSecondary, maxLines = 2)
        }
        Spacer(Modifier.height(16.dp))
        val audio = spoken.audio
        if (audio != null && key != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier
                        .size(TerminalTokens.Touch.regular)
                        .clip(CircleShape)
                        .background(c.inverseFill)
                        .clickable(role = Role.Button) {
                            val p = player ?: return@clickable
                            if (mine) p.toggle() else p.play(content.localFile(audio.ref), key, audio.ref.durationMs)
                        }
                        .semantics { contentDescription = if (playing) s.pause else s.playAgain },
                    contentAlignment = Alignment.Center,
                ) {
                    Glyph(if (playing) GuideGlyph.PAUSE else GuideGlyph.PLAY, 44.dp, c.inverseOnFill)
                }
                Spacer(Modifier.width(20.dp))
                Txt(
                    if (playing) GuideStrings.languageName(audio.lang, lang) else s.playAgain,
                    TerminalType.item,
                    c.textPrimary,
                    maxLines = 1,
                )
            }
        } else {
            Txt(s.noAudio(GuideStrings.languageName(spoken.spoken.lang, lang)), TerminalType.body, c.textSecondary, maxLines = 2)
        }
    }
}

/** 顶栏「常用语」入口：内容包带了短语库才出现；开着时中性反色，再点一下关掉 */
@Composable
fun PhrasesToggle(session: GuideSession) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang).phrases
    val on = session.mode == GuideMode.PHRASES
    Pressable(
        onClick = { if (on) session.closePhrases() else session.openPhrases() },
        modifier = Modifier.height(TerminalTokens.Touch.min),
        fill = if (on) c.inverseFill else c.surfacePanel,
        description = s.title,
    ) {
        Box(Modifier.padding(horizontal = 24.dp), contentAlignment = Alignment.Center) {
            Txt(s.title, TerminalType.label, if (on) c.inverseOnFill else c.textSecondary, maxLines = 1)
        }
    }
}
