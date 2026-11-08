package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageMediaRef

/**
 * 讲解离线播放的选取规则（多语言与语音 §4.8、§5.5；终端只放本地已同步的音频，断网照常）。
 *
 * 和 [ContentSelect.pickAudio]（与 Node 对拍的「包里有哪条」）同一条回退链、同一个格式偏好，多一步「本地文件在不在」：
 * - 沿回退链（所选语种 → 它的回退语种 → 清单回退链 → 默认语种）逐个语种找；
 * - 同一语种里按终端偏好（opus → mp3）逐个格式试，首选格式的文件不在本地（被回收、损坏或还没下完）就试另一种格式；
 * - 这一语种一个本地文件都没有，接着找链上的下一个语种，直到默认语种；
 * - 都没有返回 null：界面不出播放条（不放链以外的语种，不联网取）。
 *
 * 选到的语种与所选语种不同时 [ContentSelect.PickedAudio.fallback] 为 true，界面标「暂无韩文讲解，播放英文」。
 */
object NarrationSelect {
    fun pick(
        chain: List<String>,
        audio: List<PackageMediaRef>,
        lang: String,
        exists: (PackageMediaRef) -> Boolean,
        target: ContentSelect.AudioTarget = ContentSelect.AudioTarget.TERMINAL,
    ): ContentSelect.PickedAudio? {
        for (l in chain) {
            val hit = ranked(audio.filter { it.lang == l }, target).firstOrNull(exists)
            if (hit != null) return ContentSelect.PickedAudio(hit, l, l != lang)
        }
        return null
    }

    /** 同一语种内按格式偏好排序（终端 opus → mp3，H5 mp3 → opus；不认识的格式排最后），稳定排序保留包里的顺序 */
    fun ranked(refs: List<PackageMediaRef>, target: ContentSelect.AudioTarget = ContentSelect.AudioTarget.TERMINAL): List<PackageMediaRef> {
        val order = if (target == ContentSelect.AudioTarget.TERMINAL) listOf("opus", "mp3") else listOf("mp3", "opus")
        fun rank(r: PackageMediaRef): Int {
            val i = order.indexOf(r.format ?: r.file.substringAfterLast('.'))
            return if (i < 0) order.size else i
        }
        return refs.sortedBy(::rank)
    }

    /** 播放器里讲解这一条的标识：「点位|实际语种」 */
    fun key(poiId: String, lang: String): String = "$poiId|$lang"

    /** 播放器当前这条是不是这个点位的讲解（任何语种） */
    fun isFor(key: String?, poiId: String): Boolean = key != null && key.startsWith("$poiId|")

    /**
     * 换语言时：在放（或暂停在）这个点位的讲解，就换成新语种的音轨；返回要放的新 key，不用换时 null。
     * 新语种回退后还是同一个实际语种（key 不变）时不重放。
     */
    fun switchedKey(currentKey: String?, poiId: String, newKey: String?): String? {
        if (!isFor(currentKey, poiId) || newKey == null || newKey == currentKey) return null
        return newKey
    }

    /**
     * 界面变化后播放器要不要停（讲解与常用语共用一个播放器）：
     * - 讲解只在停在这个点位的详情页时继续放；离开详情、换了点位、回首页（含闲置清理）、进屏保都停；
     * - 常用语（key 以 [PhraseBoard.KEY_PREFIX] 开头）只在常用语页开着时继续放。
     * [detailPoiId] 是当前详情页的点位（不在详情页为 null）；[phrasesOpen] 常用语页是否开着。播放器空着时不用停。
     */
    fun shouldStop(currentKey: String?, detailPoiId: String?, phrasesOpen: Boolean = false): Boolean {
        if (currentKey == null) return false
        if (PhraseBoard.isPhraseKey(currentKey)) return !phrasesOpen
        return detailPoiId == null || !isFor(currentKey, detailPoiId)
    }

    /**
     * 点位轮播轮到有声视频、播放编排选了「播视频时暂停讲解」（[PlaybackPlan] 的 pauseNarration）：
     * 讲解正在放就先暂停。常用语不归视频管（它只在常用语页放，详情页里不会出现）。
     */
    fun pauseForVideo(currentKey: String?, playing: Boolean, pauseNarration: Boolean): Boolean =
        pauseNarration && playing && currentKey != null && !PhraseBoard.isPhraseKey(currentKey)

    /**
     * 这段视频换下（轮到下一项、被游客翻走）后，被它暂停的讲解要不要接着放：还是同一条、停在原处没放完才接。
     * 游客中途自己点了讲解（已在放）、换了语种（key 变了）、放完了，都不动。
     * [leaving] = 整个轮播撤掉（离开详情、闲置回首页、进屏保）：不接，交给 [shouldStop] 停掉，免得先响一下再停。
     */
    fun resumeAfterVideo(pausedKey: String?, currentKey: String?, playing: Boolean, ended: Boolean, leaving: Boolean): Boolean =
        !leaving && pausedKey != null && currentKey == pausedKey && !playing && !ended
}
