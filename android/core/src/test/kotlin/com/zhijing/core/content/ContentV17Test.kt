package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageDisplayLevel
import com.zhijing.core.generated.pkg.PackageMediaRef
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.generated.pkg.PackagePoiBlocksItem
import com.zhijing.core.generated.pkg.PackagePoiBlocksItemKind
import com.zhijing.core.generated.pkg.PackagePoiText
import com.zhijing.core.generated.pkg.PackagePois
import com.zhijing.core.generated.pkg.PackageText
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 内容包 v1.7 解析（R25）：PackagePoi 的 tags / closed / closedReason / blocks（含 gallery 图集块）
 * 与图片引用的 id（blocks 按它对位）。JSON 按打包器实际输出的形状写，老包（没有这些字段）照常解析。
 * 本沙箱跑不了 Gradle（守护进程通信卡死，已知限制），本文件由总控在正常机器跑 :core 测试。
 */
class ContentV17Test {
    private val json = Json { ignoreUnknownKeys = true }

    private val poisJson = """
        {
          "pois": [
            {
              "id": "poi-1",
              "spaceId": "space-1",
              "code": "A01",
              "iconKey": "ic_poi_scenic",
              "x": 120.0,
              "y": 80.0,
              "displayLevel": "far",
              "labelPrinted": false,
              "texts": [
                { "lang": "zh-Hans", "title": "湖心亭", "summary": "临湖小亭", "body": "正文", "script": null }
              ],
              "aliases": [],
              "searchKeys": ["huxinting", "hxt"],
              "openHours": [{ "lang": "zh-Hans", "text": "09:00–17:00" }],
              "tags": ["亲子线路", "必看"],
              "closed": true,
              "closedReason": [{ "lang": "zh-Hans", "text": "设备检修" }],
              "blocks": [
                { "kind": "audio" },
                { "kind": "gallery", "mediaIds": ["m-b", "m-a"] },
                { "kind": "text" },
                { "kind": "media", "mediaId": "m-v1" }
              ],
              "images": [
                { "id": "m-a", "file": "blobs/a.webp", "sha256": "${"a".repeat(64)}", "role": "cover" },
                { "id": "m-b", "file": "blobs/b.webp", "sha256": "${"b".repeat(64)}", "role": "gallery" }
              ],
              "audio": [],
              "videos": [
                { "id": "m-v1", "file": "blobs/v1.mp4", "sha256": "${"c".repeat(64)}", "role": "video" }
              ]
            },
            {
              "id": "poi-2",
              "spaceId": "space-1",
              "code": null,
              "iconKey": "ic_poi_rest",
              "x": 10.0,
              "y": 10.0,
              "displayLevel": "near",
              "labelPrinted": true,
              "texts": [{ "lang": "zh-Hans", "title": "休息区" }],
              "aliases": [],
              "searchKeys": [],
              "openHours": [],
              "images": [],
              "audio": []
            }
          ]
        }
    """.trimIndent()

    @Test
    fun parsesV17Fields() {
        val parsed = json.decodeFromString<PackagePois>(poisJson)
        val poi = parsed.pois[0]
        assertEquals(listOf("亲子线路", "必看"), poi.tags)
        assertEquals(true, poi.closed)
        assertEquals("设备检修", poi.closedReason?.single()?.text)
        assertEquals(
            listOf(
                PackagePoiBlocksItemKind.AUDIO,
                PackagePoiBlocksItemKind.GALLERY,
                PackagePoiBlocksItemKind.TEXT,
                PackagePoiBlocksItemKind.MEDIA,
            ),
            poi.blocks?.map { it.kind },
        )
        assertEquals(listOf("m-b", "m-a"), poi.blocks?.get(1)?.mediaIds)
        assertEquals("m-v1", poi.blocks?.get(3)?.mediaId)
        assertEquals(listOf("m-a", "m-b"), poi.images.map { it.id })
        assertEquals("m-v1", poi.videos?.single()?.id)
    }

    @Test
    fun oldPackageWithoutV17FieldsStillParses() {
        val poi = json.decodeFromString<PackagePois>(poisJson).pois[1]
        assertNull(poi.tags)
        assertNull(poi.closed)
        assertNull(poi.closedReason)
        assertNull(poi.blocks)
    }

    private fun ref(id: String, file: String) =
        PackageMediaRef(id = id, file = file, sha256 = "0".repeat(64))

    private fun poi(
        blocks: List<PackagePoiBlocksItem>?,
        images: List<PackageMediaRef> = listOf(ref("m-a", "blobs/a.webp"), ref("m-b", "blobs/b.webp")),
        videos: List<PackageMediaRef> = listOf(ref("m-v1", "blobs/v1.mp4")),
    ) = PackagePoi(
        id = "poi-1",
        spaceId = "space-1",
        iconKey = "ic_poi_scenic",
        x = 0.0,
        y = 0.0,
        displayLevel = PackageDisplayLevel.FAR,
        labelPrinted = false,
        texts = listOf(PackagePoiText(lang = "zh-Hans", title = "湖心亭")),
        aliases = emptyList(),
        searchKeys = emptyList(),
        openHours = emptyList<PackageText>(),
        blocks = blocks,
        images = images,
        audio = emptyList(),
        videos = videos,
    )

    @Test
    fun blockPlanFollowsStoredOrderAndGalleryOrder() {
        val plan = PoiBlockPlan.plan(
            poi(
                blocks = listOf(
                    PackagePoiBlocksItem(PackagePoiBlocksItemKind.AUDIO),
                    PackagePoiBlocksItem(PackagePoiBlocksItemKind.GALLERY, mediaIds = listOf("m-b", "m-a")),
                    PackagePoiBlocksItem(PackagePoiBlocksItemKind.TEXT),
                    PackagePoiBlocksItem(PackagePoiBlocksItemKind.MEDIA, mediaId = "m-v1"),
                ),
            ),
        )
        assertEquals(4, plan.size)
        assertTrue(plan[0] is PoiBlockPlan.Section.Audio)
        assertEquals(
            listOf("blobs/b.webp", "blobs/a.webp"),
            (plan[1] as PoiBlockPlan.Section.Gallery).refs.map { it.file },
        )
        assertTrue(plan[2] is PoiBlockPlan.Section.Text)
        assertEquals("blobs/v1.mp4", (plan[3] as PoiBlockPlan.Section.Media).ref.file)
    }

    @Test
    fun blockPlanDropsStaleAndDuplicateRefs() {
        val plan = PoiBlockPlan.plan(
            poi(
                blocks = listOf(
                    PackagePoiBlocksItem(PackagePoiBlocksItemKind.MEDIA, mediaId = "m-gone"),
                    PackagePoiBlocksItem(PackagePoiBlocksItemKind.GALLERY, mediaIds = listOf("m-a", "m-a", "m-v1")),
                    PackagePoiBlocksItem(PackagePoiBlocksItemKind.MEDIA, mediaId = "m-a"),
                    PackagePoiBlocksItem(PackagePoiBlocksItemKind.TEXT),
                ),
            ),
        )
        // m-gone 对不上剔除；图集只收图片且去重（m-v1 是视频不进图集）；m-a 已被图集认领，单列 media 不再重复
        assertEquals(2, plan.size)
        assertEquals(listOf("blobs/a.webp"), (plan[0] as PoiBlockPlan.Section.Gallery).refs.map { it.file })
        assertTrue(plan[1] is PoiBlockPlan.Section.Text)
    }

    @Test
    fun blockPlanDefaultsWhenNoBlocks() {
        val plan = PoiBlockPlan.plan(poi(blocks = null))
        assertEquals(4, plan.size)
        assertTrue(plan[0] is PoiBlockPlan.Section.Text)
        assertEquals(
            listOf("blobs/a.webp", "blobs/b.webp"),
            (plan[1] as PoiBlockPlan.Section.Gallery).refs.map { it.file },
        )
        assertEquals("blobs/v1.mp4", (plan[2] as PoiBlockPlan.Section.Media).ref.file)
        assertTrue(plan[3] is PoiBlockPlan.Section.Audio)
    }
}
