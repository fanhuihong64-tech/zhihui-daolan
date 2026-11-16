package com.zhijing.core.iso

import com.zhijing.core.map.ViewPoint
import java.io.ByteArrayInputStream
import java.io.File
import java.util.Base64
import java.util.zip.GZIPInputStream
import java.util.zip.ZipInputStream
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 把几何核心的真实输出画成 SVG（只用于人工看形状，不参与正式界面）。
 * 产物在 `core/build/iso-preview/`：`preview.html` 带场景名，`preview-notext.html` 不带字。
 * 颜色只在这份预览里把 [IsoShade] token 映射成墨白面阶，核心代码本身不写颜色。
 *
 * 最后一格用测试资源 `fixture-v1.zip` 里真实的 PMTiles 底图（1600×900）当地面，手放 4 段墙，
 * 用来目测「底图上印的字是否保持正」。底图从测试资源现场解析，不往仓库里放图片。
 */
class IsoPreviewTest {
    private val style = IsoStyle(wallHeight = 40.0, wallThickness = 6.0, quality = IsoQuality.HIGH, cutaway = true)

    @Test
    fun writesPreviewSheets() {
        val dir = File(System.getProperty("user.dir"), "build/iso-preview")
        dir.mkdirs()

        val shapes = listOf(
            Shape("矩形", scene(
                IsoSpace("rect", ring(0.0, 0.0, 100.0, 0.0, 100.0, 100.0, 0.0, 100.0)),
            ), 3.2),
            Shape("L 形", scene(
                IsoSpace(
                    "l",
                    ring(0.0, 0.0, 120.0, 0.0, 120.0, 60.0, 60.0, 60.0, 60.0, 120.0, 0.0, 120.0),
                ),
            ), 2.8),
            Shape("庭院", scene(
                IsoSpace(
                    "yard",
                    ring(0.0, 0.0, 200.0, 0.0, 200.0, 200.0, 0.0, 200.0),
                    holes = listOf(ring(60.0, 60.0, 140.0, 60.0, 140.0, 140.0, 60.0, 140.0)),
                ),
            ), 2.0),
            Shape("旋转 90°", scene(
                IsoSpace("rot", ring(80.0, -20.0, 80.0, 80.0, 20.0, 80.0, 20.0, -20.0)),
            ), 3.2),
        )

        val sheets = ArrayList<Pair<String, String>>()
        for (shape in shapes) {
            for (projection in listOf(IsoProjection.PITCH, IsoProjection.OBLIQUE)) {
                val camera = IsoCamera(
                    centerX = shape.center.x,
                    centerY = shape.center.y,
                    scale = shape.scale,
                    projection = projection,
                )
                val frame = IsoProjector.frame(IsoMesher.prepare(shape.scene, style), camera)
                val label = if (projection == IsoProjection.PITCH) "旧 pitch 正交" else "斜二测"
                sheets += "${shape.name} · $label" to svg(frame)
            }
        }

        sheets += "真实 fixture 底图叠墙 · 斜二测（印字保持正）" to realBasemapSvg()

        dir.resolve("preview.html").writeText(page(sheets, withText = true), Charsets.UTF_8)
        val noText = dir.resolve("preview-notext.html")
        noText.writeText(page(sheets, withText = false), Charsets.UTF_8)
        assertTrue(dir.resolve("preview.html").length() > 0)
        assertTrue(noText.length() > 0)
        assertTrue(sheets.all { it.second.contains("<path") })
        assertTrue(sheets.last().second.contains("<image"))
    }

    private data class Shape(val name: String, val scene: IsoScene, val scale: Double) {
        val center: ViewPoint
            get() {
                val pts = scene.spaces.first().outline.points
                return ViewPoint(pts.map { it.x }.average(), pts.map { it.y }.average())
            }
    }

    private fun scene(vararg spaces: IsoSpace) = IsoScene(spaces = spaces.toList())

    private fun ring(vararg xy: Double): IsoRing =
        IsoRing(xy.toList().chunked(2).map { ViewPoint(it[0], it[1]) })

    private fun page(sheets: List<Pair<String, String>>, withText: Boolean): String {
        val cells = sheets.joinToString("\n") { (title, svg) ->
            val caption = if (withText) "<figcaption>$title</figcaption>" else ""
            "<figure>$svg$caption</figure>"
        }
        return """
            <!doctype html>
            <html lang="zh-Hans"><head><meta charset="utf-8"><title>2.5D 预研几何预览</title>
            <style>
              body { margin: 0; background: #FBF8F1; color: #1F1B16;
                     font: 400 15px/1.5 system-ui, sans-serif; }
              main { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; padding: 16px; }
              figure { margin: 0; background: #FFFDF8; border: 1px solid rgba(31,27,22,.08);
                       border-radius: 16px; padding: 8px; }
              svg { display: block; width: 100%; height: auto; }
              figcaption { padding: 6px 4px 2px; color: #5E554A; }
            </style></head>
            <body><main>$cells</main></body></html>
        """.trimIndent()
    }

    private fun svg(frame: IsoFrame, viewBox: String? = null): String {
        val all = frame.commands.flatMap { c -> c.points + c.holes.flatten() }
        val minX = all.minOf { it.x } - 20
        val minY = all.minOf { it.y } - 20
        val maxX = all.maxOf { it.x } + 20
        val maxY = all.maxOf { it.y } + 20
        val vb = viewBox ?: "$minX $minY ${maxX - minX} ${maxY - minY}"
        val body = frame.commands.joinToString("\n") { command -> path(command) }
        return """
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="$vb"
                 role="img" aria-label="2.5D 几何预览">
              $body
            </svg>
        """.trimIndent()
    }

    /**
     * 真实 fixture 底图：从测试资源的 PMTiles 里取最高级瓦片，按瓦片坐标拼成 1600×900 地面，
     * 再叠一栋 4 面墙的小房间。图片以 data URI 内嵌，预览文件可以单独拷走。
     */
    private fun realBasemapSvg(): String {
        val tiles = FixtureBasemap.tiles()
        assertTrue("fixture 底图应能解析出瓦片", tiles.isNotEmpty())
        val room = IsoScene(
            walls = listOf(
                IsoWall(ViewPoint(1200.0, 650.0), ViewPoint(1550.0, 650.0)),
                IsoWall(ViewPoint(1550.0, 650.0), ViewPoint(1550.0, 880.0)),
                IsoWall(ViewPoint(1550.0, 880.0), ViewPoint(1200.0, 880.0)),
                IsoWall(ViewPoint(1200.0, 880.0), ViewPoint(1200.0, 650.0)),
            ),
        )
        val wallStyle = style.copy(wallHeight = 100.0, cutaway = false)
        val frame = IsoProjector.frame(
            IsoMesher.prepare(room, wallStyle),
            IsoCamera(centerX = 0.0, centerY = 0.0, scale = 1.0),
        )
        val images = tiles.joinToString("\n") { tile ->
            "<image x=\"${tile.x * 512}\" y=\"${tile.y * 512}\" width=\"512\" height=\"512\" " +
                "preserveAspectRatio=\"none\" href=\"data:image/webp;base64,${tile.base64}\"/>"
        }
        val walls = frame.commands
            .filter { it.surface != IsoSurface.FLOOR }
            .joinToString("\n") { command -> path(command) }
        return """
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"
                 role="img" aria-label="真实底图叠墙">
              $images
              $walls
            </svg>
        """.trimIndent()
    }

    private fun path(command: IsoDrawCommand): String {
        val d = buildString {
            append(subPath(command.points))
            command.holes.forEach { append(' ').append(subPath(it)) }
        }
        val fill = when (command.shade) {
            IsoShade.FLOOR -> "#EFE9DD"
            IsoShade.SHADOW -> "#DED4C4"
            IsoShade.TOP -> "#CFC5B4"
            IsoShade.FACE_LIT -> "#B9AE9C"
            IsoShade.FACE_MID -> "#A99D8A"
            IsoShade.FACE_SHADE -> "#8C806E"
        }
        return "<path d=\"$d\" fill=\"$fill\" fill-rule=\"evenodd\" " +
            "stroke=\"#1F1B16\" stroke-opacity=\".18\" stroke-width=\".8\"/>"
    }

    private fun subPath(points: List<ViewPoint>): String = buildString {
        points.forEachIndexed { i, p ->
            if (i > 0) append(' ')
            append(if (i == 0) "M" else "L").append(' ').append(fmt(p.x)).append(' ').append(fmt(p.y))
        }
        append(" Z")
    }

    private fun fmt(v: Double): String = String.format(java.util.Locale.US, "%.2f", v)

    private data class Tile(val x: Int, val y: Int, val base64: String)

    /** 只读测试资源，不联网、不写仓库；解析 PMTiles v3 的根目录与 gzip 目录。 */
    private object FixtureBasemap {
        fun tiles(): List<Tile> {
            val zip = IsoPreviewTest::class.java.classLoader
                ?.getResourceAsStream("fixture-v1.zip")
                ?.use { it.readBytes() }
                ?: return emptyList()
            val pmtiles = readZipEntry(zip, ".pmtiles") ?: return emptyList()
            val rootOffset = u64(pmtiles, 8)
            val rootLength = u64(pmtiles, 16)
            val tileDataOffset = u64(pmtiles, 56)
            var root = pmtiles.copyOfRange(rootOffset.toInt(), (rootOffset + rootLength).toInt())
            if (root.size >= 2 && root[0] == 0x1f.toByte() && root[1] == 0x8b.toByte()) {
                root = GZIPInputStream(ByteArrayInputStream(root)).use { it.readBytes() }
            }
            val entries = readDirectory(root)
            if (entries.isEmpty()) return emptyList()

            val maxZ = entries.maxOf { entryZ(it.id) }
            val n = 1 shl maxZ
            val base = ((1L shl (2 * maxZ)) - 1) / 3
            return entries.mapNotNull { entry ->
                if (entryZ(entry.id) != maxZ) return@mapNotNull null
                val (hx, hy) = hilbert(n, entry.id - base)
                val tx = hx.toInt() - n / 2
                val ty = hy.toInt() - n / 2
                val bytes = pmtiles.copyOfRange(
                    (tileDataOffset + entry.offset).toInt(),
                    (tileDataOffset + entry.offset + entry.length).toInt(),
                )
                Tile(tx, ty, Base64.getEncoder().encodeToString(bytes))
            }
        }

        private fun readZipEntry(zip: ByteArray, suffix: String): ByteArray? {
            ZipInputStream(ByteArrayInputStream(zip)).use { input ->
                while (true) {
                    val entry = input.nextEntry ?: return null
                    if (entry.name.endsWith(suffix)) return input.readBytes()
                }
            }
        }

        private data class Entry(val id: Long, val length: Long, val offset: Long)

        private fun readDirectory(data: ByteArray): List<Entry> {
            val cursor = Cursor(data)
            val count = cursor.varint().toInt()
            val ids = LongArray(count) { 0L }
            var current = 0L
            for (i in ids.indices) {
                current += cursor.varint()
                ids[i] = current
            }
            repeat(count) { cursor.varint() }
            val lengths = LongArray(count) { cursor.varint() }
            val out = ArrayList<Entry>(count)
            var prevOffset = 0L
            var prevLength = 0L
            for (i in 0 until count) {
                val raw = cursor.varint()
                val offset = prevOffset + prevLength + if (raw == 0L) 0L else raw - 1L
                out += Entry(ids[i], lengths[i], offset)
                prevOffset = offset
                prevLength = lengths[i]
            }
            return out
        }

        private class Cursor(private val data: ByteArray) {
            private var pos = 0

            fun varint(): Long {
                var value = 0L
                var shift = 0
                while (true) {
                    val b = data[pos++].toInt()
                    value = value or ((b.toLong() and 0x7f) shl shift)
                    if (b and 0x80 == 0) return value
                    shift += 7
                }
            }
        }

        private fun u64(data: ByteArray, offset: Int): Long {
            var value = 0L
            for (i in 0 until 8) value = value or ((data[offset + i].toLong() and 0xff) shl (8 * i))
            return value
        }

        private fun entryZ(id: Long): Int {
            var z = 0
            while (base(z + 1) <= id) z++
            return z
        }

        private fun base(z: Int): Long = ((1L shl (2 * z)) - 1) / 3

        private fun hilbert(n: Int, d: Long): Pair<Long, Long> {
            var x = 0L
            var y = 0L
            var s = 1L
            var t = d
            while (s < n) {
                val rx = t / 2 and 1
                val ry = (t xor rx) and 1
                if (ry == 0L) {
                    if (rx == 1L) {
                        x = s - 1 - x
                        y = s - 1 - y
                    }
                    val tmp = x
                    x = y
                    y = tmp
                }
                x += s * rx
                y += s * ry
                t /= 4
                s *= 2
            }
            return x to y
        }
    }
}
