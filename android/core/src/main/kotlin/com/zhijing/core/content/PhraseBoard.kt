package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageMediaRef
import com.zhijing.core.generated.pkg.PackagePhrase
import com.zhijing.core.generated.pkg.PackagePhrasebook

/**
 * 终端「对话」最小版（多语言与语音 §6.4 无模型降级）：只用内容包 phrases.json，按分类列短语，点一条就显示并朗读。
 * 文字与音频的选取复用 [PhraseSelect]（与 Node 对拍的规则），这里只多两件事：排成分类分组，以及朗读时只用本地在的文件。
 *
 * 两个方向（界面上一个切换）：
 * - 游客说（[Direction.VISITOR]）：列表用游客语种；点一条 → 大字显示默认语种（给工作人员看）并朗读，下面小字是游客语种的确认；
 * - 工作人员说（[Direction.STAFF]）：列表用默认语种；点一条 → 大字显示游客语种并朗读，下面小字是默认语种原文。
 * 音频跟着大字实际显示的那个语种走（看到什么就听到什么，[PhraseSelect.pickAudio] 不跨语种）；该语种没有本地音频就不播，界面提示。
 */
object PhraseBoard {
    enum class Direction { VISITOR, STAFF }

    /** 列表里的一条：短语与它在列表语种下实际显示的文字 */
    data class Item(val phrase: PackagePhrase, val label: PhraseSelect.PickedText)

    /** 一个分类分组；[name] 为 null 时界面用分类键兜底 */
    data class Section(val key: String, val name: PhraseSelect.PickedText?, val items: List<Item>)

    /**
     * 点一条后要显示与朗读的内容。
     * [spoken] 大字（朗读语种），[confirm] 小字（列表语种的原文；与大字同一语种时为 null），
     * [audio] 本地可放的音频（为 null 时不播，界面提示「暂无这条的语音」）。
     */
    data class Spoken(
        val phraseId: String,
        val spoken: PhraseSelect.PickedText,
        val confirm: PhraseSelect.PickedText?,
        val audio: ContentSelect.PickedAudio?,
    ) {
        val key: String? get() = audio?.let { key(phraseId, it.lang) }
    }

    const val KEY_PREFIX = "phrase|"

    /** 播放器里短语这一条的标识：「phrase|短语|实际语种」（和讲解的「点位|语种」区分开） */
    fun key(phraseId: String, lang: String): String = "$KEY_PREFIX$phraseId|$lang"

    fun isPhraseKey(key: String?): Boolean = key != null && key.startsWith(KEY_PREFIX)

    /** 列表语种：游客说用游客语种，工作人员说用默认语种 */
    fun listLang(direction: Direction, visitorLang: String, defaultLanguage: String): String =
        if (direction == Direction.VISITOR) visitorLang else defaultLanguage

    /** 朗读语种：游客说读给工作人员听（默认语种），工作人员说读给游客听（游客语种） */
    fun speakLang(direction: Direction, visitorLang: String, defaultLanguage: String): String =
        if (direction == Direction.VISITOR) defaultLanguage else visitorLang

    /**
     * 分组：按 phrases.json 的分类顺序，分类内按短语在文件里的顺序；没有任何文字的短语不列；空分类不列。
     * 分类表里找不到的 categoryKey（包是对的就不会出现）放到最后一组，组名为 null。
     */
    fun sections(book: PackagePhrasebook, chain: List<String>, lang: String): List<Section> {
        val items = book.phrases.mapNotNull { p -> PhraseSelect.pickText(chain, p.texts, lang)?.let { Item(p, it) } }
        val known = book.categories.map { it.key }.toSet()
        val out = book.categories.mapNotNull { c ->
            val list = items.filter { it.phrase.categoryKey == c.key }
            if (list.isEmpty()) null else Section(c.key, PhraseSelect.pickText(chain, c.names, lang), list)
        }.toMutableList()
        items.filter { it.phrase.categoryKey !in known }.groupBy { it.phrase.categoryKey }.forEach { (key, list) -> out += Section(key, null, list) }
        return out
    }

    /**
     * 点一条：[speakChain] / [speakLang] 是朗读语种的回退链与语种，[listChain] / [listLang] 是列表语种的。
     * 音频跟大字实际显示的语种走，同一语种按 opus → mp3 试本地文件（[exists]），不跨语种；文字一条都没有时返回 null。
     */
    fun speak(
        phrase: PackagePhrase,
        speakChain: List<String>,
        speakLang: String,
        listChain: List<String>,
        listLang: String,
        exists: (PackageMediaRef) -> Boolean,
    ): Spoken? {
        val spoken = PhraseSelect.pickText(speakChain, phrase.texts, speakLang) ?: return null
        val confirm = PhraseSelect.pickText(listChain, phrase.texts, listLang)?.takeIf { it.lang != spoken.lang }
        val audio = NarrationSelect.ranked(phrase.audio.filter { it.lang == spoken.lang })
            .firstOrNull(exists)
            ?.let { ContentSelect.PickedAudio(it, spoken.lang, spoken.fallback) }
        return Spoken(phrase.id, spoken, confirm, audio)
    }
}
