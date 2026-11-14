package com.zhijing.terminal

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 物件语法的守门规则：ui/screens/ 下的页面不许自己写外观数值，只能用 ui/objects 里的基件。
 * 拦三类新增代码：
 * 1. 裸数字圆角 `RoundedCornerShape(12)`（要用 TerminalTokens.Radius / ZjObject 的命名值）；
 * 2. 自制阴影 `Modifier.shadow(...)`（纸面/卡片/抓手件的影由基件给）；
 * 3. 自制渐变 `Brush.linearGradient` / `Brush.radialGradient` / `Brush.sweepGradient`
 *    （晨光渐变只在主按钮、重点卡描边、Logo 三处，由 ZjObject.sweep 提供）。
 *
 * 检查是源码文本扫描：够快、失败时直接给文件与行号；新增页面若确需新外观，先加基件，再在这里放行。
 */
class ObjectUsageGuardTest {
    private val rules = listOf(
        "裸数字圆角" to Regex("""RoundedCornerShape\(\s*\d"""),
        "自制阴影" to Regex("""\.shadow\s*\("""),
        "自制渐变" to Regex("""Brush\.(linear|radial|sweep)Gradient|linearGradient\s*\("""),
    )

    @Test
    fun screensUseObjectsInsteadOfHandRolledAppearance() {
        val dir = screensDir()
        val files = dir.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()
        assertTrue("找不到页面源码目录：${dir.absolutePath}", files.isNotEmpty())
        val offenders = mutableListOf<String>()
        for (file in files) {
            file.readLines().forEachIndexed { index, line ->
                if (line.trimStart().startsWith("//") || line.trimStart().startsWith("*")) return@forEachIndexed
                for ((name, rule) in rules) {
                    if (rule.containsMatchIn(line)) {
                        offenders += "${file.name}:${index + 1} $name → ${line.trim()}"
                    }
                }
            }
        }
        assertTrue(
            "页面里出现了自写外观（请改用 ui/objects 的基件，或把新外观做成基件）：\n" + offenders.joinToString("\n"),
            offenders.isEmpty(),
        )
    }

    private fun screensDir(): File {
        val candidates = listOf(
            File("src/main/kotlin/com/zhijing/terminal/ui/screens"),
            File("app/src/main/kotlin/com/zhijing/terminal/ui/screens"),
        )
        return candidates.firstOrNull { it.isDirectory } ?: candidates.first()
    }
}
