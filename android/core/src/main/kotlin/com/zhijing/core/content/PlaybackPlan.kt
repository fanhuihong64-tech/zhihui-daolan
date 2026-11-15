package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackagePlaybackItemKind
import com.zhijing.core.generated.pkg.PackagePlaybackItemVideoEnd
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.generated.pkg.PackagePoiPlaybackAdvance
import com.zhijing.core.generated.pkg.PackagePoiPlaybackNarration
import com.zhijing.core.generated.pkg.PackageText

/**
 * 内容包 v1.4 点位图片视频播放编排，照抄 web/packages/pack/src/playback.ts 的 playbackPlan。
 * 两边用测试向量 poi-playback-v14.json 对拍（PlaybackPlanTest；Node 侧 tools/package-build/test/playback.test.ts）。
 *
 * 1. 有 playback 用它的顺序；没有（v1.1–v1.3 的旧包）时按 images（封面在前）→ videos，图片每张 6 秒、视频播完下一项、
 *    自动轮播、播视频时暂停讲解。新字段在生成的类里都是可空带默认值，旧包照常解析。
 * 2. 指向包里不存在的文件的项丢掉（compact 档不带视频时视频项就这样消失）。
 * 3. 图片停留：项自己的 → playback.imageMs → 6000；视频时长：项自己的 → videos[] 里的 → 未知（null）。
 * 4. 往下走：手动翻页一律 MANUAL；自动轮播时图片 TIMER、视频 VIDEO_END，设了循环就 LOOP（停在这一段）。
 * 5. 声音：视频静音 → 不出声、讲解不受影响；否则 pause_narration → 播这段时暂停讲解；mute_video → 讲解在播时这段静音。
 * 6. 说明按语种回退链取，都没有为 null。
 * 7. 总时长：每项之和（循环视频按一遍算）；有一项未知则为 null。
 */
object PlaybackPlan {
    const val DEFAULT_IMAGE_MS = 6000L

    enum class Kind { IMAGE, VIDEO }

    enum class Advance { TIMER, VIDEO_END, LOOP, MANUAL }

    enum class Mode { AUTO, MANUAL }

    data class Step(
        val kind: Kind,
        val file: String,
        /** 视频封面帧（加载前先显示）；图片为 null */
        val posterFile: String?,
        /** 这一步播多久（毫秒）；视频时长未知为 null */
        val durationMs: Long?,
        val advance: Advance,
        /** 视频本身静音（图片恒为 true） */
        val muted: Boolean,
        /** 播这段视频时暂停讲解 */
        val pauseNarration: Boolean,
        /** 讲解在播时这段视频静音 */
        val muteWhileNarrating: Boolean,
        val caption: String?,
    )

    data class Plan(val mode: Mode, val steps: List<Step>, val totalMs: Long?)

    private data class Item(
        val kind: Kind,
        val file: String,
        val durationMs: Long?,
        val loop: Boolean,
        val muted: Boolean,
        val captions: List<PackageText>,
    )

    fun plan(chain: List<String>, poi: PackagePoi, lang: String): Plan {
        val images = poi.images.associateBy { it.file }
        val videos = poi.videos.orEmpty().associateBy { it.file }
        val pb = poi.playback
        val mode = if (pb?.advance == PackagePoiPlaybackAdvance.MANUAL) Mode.MANUAL else Mode.AUTO
        val muteVideo = pb?.narration == PackagePoiPlaybackNarration.MUTE_VIDEO
        val imageMs = pb?.imageMs ?: DEFAULT_IMAGE_MS
        val items: List<Item> =
            pb?.items?.map {
                Item(
                    kind = if (it.kind == PackagePlaybackItemKind.VIDEO) Kind.VIDEO else Kind.IMAGE,
                    file = it.file,
                    durationMs = it.durationMs,
                    loop = it.videoEnd == PackagePlaybackItemVideoEnd.LOOP,
                    muted = it.muted ?: false,
                    captions = it.captions.orEmpty(),
                )
            } ?: (
                poi.images.map { Item(Kind.IMAGE, it.file, null, false, false, emptyList()) } +
                    poi.videos.orEmpty().map { Item(Kind.VIDEO, it.file, null, false, false, emptyList()) }
                )
        val steps = mutableListOf<Step>()
        for (item in items) {
            val caption = PhraseSelect.pickText(chain, item.captions, lang)?.text
            if (item.kind == Kind.IMAGE) {
                if (item.file !in images) continue
                steps += Step(
                    kind = Kind.IMAGE,
                    file = item.file,
                    posterFile = null,
                    durationMs = item.durationMs ?: imageMs,
                    advance = if (mode == Mode.MANUAL) Advance.MANUAL else Advance.TIMER,
                    muted = true,
                    pauseNarration = false,
                    muteWhileNarrating = false,
                    caption = caption,
                )
            } else {
                val ref = videos[item.file] ?: continue
                steps += Step(
                    kind = Kind.VIDEO,
                    file = item.file,
                    posterFile = ref.posterFile,
                    durationMs = item.durationMs ?: ref.durationMs,
                    advance = when {
                        mode == Mode.MANUAL -> Advance.MANUAL
                        item.loop -> Advance.LOOP
                        else -> Advance.VIDEO_END
                    },
                    muted = item.muted,
                    pauseNarration = !item.muted && !muteVideo,
                    muteWhileNarrating = !item.muted && muteVideo,
                    caption = caption,
                )
            }
        }
        val totalMs = if (steps.all { it.durationMs != null }) steps.sumOf { it.durationMs ?: 0L } else null
        return Plan(mode, steps, totalMs)
    }
}
