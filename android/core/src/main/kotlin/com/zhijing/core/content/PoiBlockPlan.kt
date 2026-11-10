package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageMediaRef
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.generated.pkg.PackagePoiBlocksItemKind

/**
 * 详情页内容按 blocks 编排（R25，内容包 v1.7）：把 [PackagePoi.blocks] 翻成一串可直接渲染的段落。
 *
 * - text → [Section.Text]；audio → [Section.Audio]（各至多一段，重复的丢弃）；
 * - media → [Section.Media]：按 mediaId 在 images / videos 里找引用（打包时引用带 id = 媒体资产 id）；
 * - gallery → [Section.Gallery]：按 mediaIds 顺序取图片引用（只取图片；视频不进图集）。
 * 引用对不上（旧包引用没有 id、或媒体已被移除）的块/单项直接剔除，不留空占位；
 * 同一媒体只出现一次（先到的块先得）。
 * 没有 blocks（旧包）或 blocks 全部失效时用默认编排：文字 → 图集（全部图片）→ 视频逐项 → 音频，
 * 与后台 @zhijing/core mergePoiBlocks 的默认编排一致。
 */
object PoiBlockPlan {
    sealed interface Section {
        data object Text : Section
        data object Audio : Section
        data class Media(val ref: PackageMediaRef) : Section
        data class Gallery(val refs: List<PackageMediaRef>) : Section
    }

    fun plan(poi: PackagePoi): List<Section> {
        val blocks = poi.blocks
        if (blocks.isNullOrEmpty()) return defaultPlan(poi)
        val imagesById = poi.images.mapNotNull { ref -> ref.id?.let { it to ref } }.toMap()
        val videosById = (poi.videos ?: emptyList()).mapNotNull { ref -> ref.id?.let { it to ref } }.toMap()
        val claimed = mutableSetOf<String>()
        val out = mutableListOf<Section>()
        var seenText = false
        var seenAudio = false
        for (block in blocks) {
            when (block.kind) {
                PackagePoiBlocksItemKind.TEXT -> if (!seenText) {
                    seenText = true
                    out += Section.Text
                }
                PackagePoiBlocksItemKind.AUDIO -> if (!seenAudio) {
                    seenAudio = true
                    out += Section.Audio
                }
                PackagePoiBlocksItemKind.MEDIA -> {
                    val id = block.mediaId ?: continue
                    if (!claimed.add(id)) continue
                    val ref = imagesById[id] ?: videosById[id] ?: continue
                    out += Section.Media(ref)
                }
                PackagePoiBlocksItemKind.GALLERY -> {
                    val refs = (block.mediaIds ?: emptyList()).mapNotNull { id ->
                        if (id in claimed) null else imagesById[id]?.also { claimed.add(id) }
                    }
                    if (refs.isNotEmpty()) out += Section.Gallery(refs)
                }
            }
        }
        // blocks 在但一项可渲染内容都没有（例如只有已失效的媒体引用）：回到默认编排，别给游客空详情
        val hasContent = out.any { it is Section.Media || it is Section.Gallery }
        val expectsMedia = poi.images.isNotEmpty() || !(poi.videos ?: emptyList()).isEmpty()
        return if (!hasContent && expectsMedia) defaultPlan(poi) else out
    }

    /** 默认编排：文字 → 图集（全部图片）→ 视频逐项 → 音频 */
    fun defaultPlan(poi: PackagePoi): List<Section> = buildList {
        add(Section.Text)
        if (poi.images.isNotEmpty()) add(Section.Gallery(poi.images))
        for (video in poi.videos ?: emptyList()) add(Section.Media(video))
        add(Section.Audio)
    }
}
