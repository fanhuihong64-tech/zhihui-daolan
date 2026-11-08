package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageMediaRef
import com.zhijing.core.generated.pkg.PackagePhrase
import com.zhijing.core.generated.pkg.PackageText

/**
 * 内容包 v1.3 常用短语库（phrases.json）的选取规则，照抄 web/packages/pack/src/select.ts 的 pickText / pickPhraseAudio。
 * 两边用测试向量 phrases-v13.json 对拍（PhrasebookTest；Node 侧 tools/package-build/test/phrases.test.ts）。
 *
 * - 文字与分类名：沿回退链取第一个有的；链上都没有再取任意有的（数组里第一条），并标回退。
 *   游客端取游客语种；给工作人员看取默认语种。
 * - 音频：跟着实际显示的那条文字的语种走，不跨语种（看到什么就听到什么）；该语种没有音频就不出播放。
 *   同语种里终端首选 opus、H5 首选 mp3。
 */
object PhraseSelect {
    /** 取到的文字与它实际的语种 */
    data class PickedText(val text: String, val lang: String, val fallback: Boolean)

    fun pickText(chain: List<String>, texts: List<PackageText>, lang: String): PickedText? {
        for (l in chain) {
            val hit = texts.firstOrNull { it.lang == l && it.text.isNotBlank() }
            if (hit != null) return PickedText(hit.text, l, l != lang)
        }
        val any = texts.firstOrNull { it.text.isNotBlank() } ?: return null
        return PickedText(any.text, any.lang, true)
    }

    fun pickAudio(
        chain: List<String>,
        phrase: PackagePhrase,
        lang: String,
        target: ContentSelect.AudioTarget = ContentSelect.AudioTarget.TERMINAL,
    ): ContentSelect.PickedAudio? {
        val shown = pickText(chain, phrase.texts, lang) ?: return null
        val order = if (target == ContentSelect.AudioTarget.TERMINAL) listOf("opus", "mp3") else listOf("mp3", "opus")
        fun rank(r: PackageMediaRef): Int {
            val i = order.indexOf(r.format ?: r.file.substringAfterLast('.'))
            return if (i < 0) order.size else i
        }
        val hit = phrase.audio.filter { it.lang == shown.lang }.minByOrNull(::rank) ?: return null
        return ContentSelect.PickedAudio(hit, shown.lang, shown.fallback)
    }
}
