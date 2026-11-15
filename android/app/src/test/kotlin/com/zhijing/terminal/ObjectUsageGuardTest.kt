package com.zhijing.terminal

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 物件语法的守门规则：界面代码不许自己写外观数值，只能用 ui/objects 里的基件。
 * 扫描整个 `com/zhijing/terminal`，只有 [EXEMPT] 两个目录例外：基件自己（ui/objects）与数值层（ui/theme）。
 * 拦这几类新增代码：
 * 1. 裸数字圆角 `RoundedCornerShape(12)`（要用 TerminalTokens / ZjObject 的命名值）；
 * 2. 自制阴影 `Modifier.shadow(...)`（纸面/卡片/抓手件的影由基件给）；
 * 3. 自制渐变 `Brush.linearGradient` / `radialGradient` / `sweepGradient` / `verticalGradient` /
 *    `horizontalGradient`（晨光渐变只在主按钮、重点卡描边、Logo 三处，由 ZjObject 提供）；
 * 4. 旧的按钮/可点面组件（TerminalButton / Pressable）——页面改用 ZjButton / ZjCard。
 *
 * 检查是源码文本扫描：够快、失败时直接给文件与行号；新增页面若确需新外观，先加基件，再在这里放行。
 */
class ObjectUsageGuardTest {
    private val rules = listOf(
        "裸数字圆角" to Regex("""RoundedCornerShape\(\s*\d"""),
        "自制阴影" to Regex("""\.shadow\s*\("""),
        "自制渐变" to Regex("""Brush\.(linear|radial|sweep|vertical|horizontal)Gradient|(linear|vertical|horizontal)Gradient\s*\("""),
        "旧按钮组件" to Regex("""\b(TerminalButton|Pressable)\s*\("""),
    )

    @Test
    fun screensUseObjectsInsteadOfHandRolledAppearance() {
        val root = sourcesDir()
        val files = root.walkTopDown()
            .filter { it.isFile && it.extension == "kt" }
            .filterNot { file -> EXEMPT.any { file.relativeTo(root).invariantSeparatorsPath.startsWith("$it/") } }
            .toList()
        assertTrue("找不到界面源码目录：${root.absolutePath}", files.isNotEmpty())
        val offenders = mutableListOf<String>()
        for (file in files) {
            val path = file.relativeTo(root).invariantSeparatorsPath
            file.readLines().forEachIndexed { index, line ->
                if (line.trimStart().startsWith("//") || line.trimStart().startsWith("*")) return@forEachIndexed
                for ((name, rule) in rules) {
                    if (rule.containsMatchIn(line)) {
                        offenders += "$path:${index + 1} $name → ${line.trim()}"
                    }
                }
            }
        }
        assertTrue(
            "界面里出现了自写外观（请改用 ui/objects 的基件，或把新外观做成基件）：\n" + offenders.joinToString("\n"),
            offenders.isEmpty(),
        )
    }

    private fun sourcesDir(): File {
        val candidates = listOf(
            File("src/main/kotlin/com/zhijing/terminal"),
            File("app/src/main/kotlin/com/zhijing/terminal"),
        )
        return candidates.firstOrNull { it.isDirectory } ?: candidates.first()
    }

    private companion object {
        /** 基件自己与数值层：只有这两处可以出现形状 / 影 / 渐变的原始数值 */
        val EXEMPT = listOf("ui/objects", "ui/theme")
    }
}
