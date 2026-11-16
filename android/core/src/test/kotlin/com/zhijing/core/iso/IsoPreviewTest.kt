package com.zhijing.core.iso

import com.zhijing.core.map.ViewPoint
import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 把几何核心的真实输出画成 SVG（只用于人工看形状，不参与正式界面）。
 * 产物在 `core/build/iso-preview/`：`preview.html` 带场景名，`preview-notext.html` 不带字。
 * 颜色只在这份预览里把 [IsoShade] token 映射成墨白面阶，核心代码本身不写颜色。
 */
class IsoPreviewTest {
    @Test
    fun writesPreviewSheets() {
        val dir = File(System.getProperty("user.dir"), "build/iso-preview")
        dir.mkdirs()

        val scenes = listOf(
            Sheet(
                "矩形 · 切近墙（4 面墙，画 3 面）",
                scene(
                    IsoSpace(
                        id = "rect",
                        outline = ring(0.0, 0.0, 100.0, 0.0, 100.0, 100.0, 0.0, 100.0),
                    ),
                ),
                3.2,
                cutaway = true,
            ),
            Sheet(
                "矩形 · 不切近墙（南墙挡住地面）",
                scene(
                    IsoSpace(
                        id = "rect",
                        outline = ring(0.0, 0.0, 100.0, 0.0, 100.0, 100.0, 0.0, 100.0),
                    ),
                ),
                3.2,
                cutaway = false,
            ),
            Sheet(
                "L 形 · 切近墙（6 面墙，画 4 面）",
                scene(
                    IsoSpace(
                        id = "l",
                        outline = ring(0.0, 0.0, 120.0, 0.0, 120.0, 60.0, 60.0, 60.0, 60.0, 120.0, 0.0, 120.0),
                    ),
                ),
                2.8,
                cutaway = true,
            ),
            Sheet(
                "庭院 · 切近墙（8 面墙，画 6 面）",
                scene(
                    IsoSpace(
                        id = "yard",
                        outline = ring(0.0, 0.0, 200.0, 0.0, 200.0, 200.0, 0.0, 200.0),
                        holes = listOf(ring(60.0, 60.0, 140.0, 60.0, 140.0, 140.0, 60.0, 140.0)),
                    ),
                ),
                2.0,
                cutaway = true,
            ),
            Sheet(
                "旋转 90° · 切近墙",
                scene(
                    IsoSpace(
                        id = "rot",
                        outline = ring(80.0, -20.0, 80.0, 80.0, 20.0, 80.0, 20.0, -20.0),
                    ),
                ),
                3.2,
                cutaway = true,
            ),
        )

        val sheets = scenes.map { item ->
            val center = item.scene.spaces.first().outline.points.let { pts ->
                ViewPoint(pts.map { it.x }.average(), pts.map { it.y }.average())
            }
            val style = IsoStyle(
                wallHeight = 40.0,
                wallThickness = 6.0,
                quality = IsoQuality.HIGH,
                cutaway = item.cutaway,
            )
            val frame = IsoProjector.frame(
                IsoMesher.prepare(item.scene, style),
                IsoCamera(centerX = center.x, centerY = center.y, scale = item.scale, pitchDegrees = 55.0),
            )
            item.title to svg(frame)
        }

        dir.resolve("preview.html").writeText(page(sheets, withText = true), Charsets.UTF_8)
        val noText = dir.resolve("preview-notext.html")
        noText.writeText(page(sheets, withText = false), Charsets.UTF_8)
        assertTrue(dir.resolve("preview.html").length() > 0)
        assertTrue(noText.length() > 0)
        assertTrue(sheets.all { it.second.contains("<path") })
    }

    private fun scene(vararg spaces: IsoSpace) = IsoScene(spaces = spaces.toList())

    private data class Sheet(
        val title: String,
        val scene: IsoScene,
        val scale: Double,
        val cutaway: Boolean,
    )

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

    private fun svg(frame: IsoFrame): String {
        val all = frame.commands.flatMap { c -> c.points + c.holes.flatten() }
        val minX = all.minOf { it.x } - 20
        val minY = all.minOf { it.y } - 20
        val maxX = all.maxOf { it.x } + 20
        val maxY = all.maxOf { it.y } + 20
        val body = frame.commands.joinToString("\n") { command -> path(command) }
        return """
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="$minX $minY ${maxX - minX} ${maxY - minY}"
                 role="img" aria-label="2.5D 几何预览">
              <rect x="$minX" y="$minY" width="${maxX - minX}" height="${maxY - minY}" fill="#F4EFE5"/>
              $body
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
}
