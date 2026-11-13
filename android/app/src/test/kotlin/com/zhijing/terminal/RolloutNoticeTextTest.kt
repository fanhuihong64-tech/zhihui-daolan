package com.zhijing.terminal

import com.zhijing.core.notice.RolloutNoticeView
import com.zhijing.terminal.guide.GuideStrings
import com.zhijing.terminal.guide.noticeText
import org.junit.Assert.assertEquals
import org.junit.Test

/** 提示条文案：中文按后台示例，其余语种走同一张导览文案表（不把中文写死在代码里）。 */
class RolloutNoticeTextTest {
    private val zh = GuideStrings.of("zh")
    private val en = GuideStrings.of("en")

    @Test
    fun downloadingShowsTitleAndVersionLabel() {
        val view = RolloutNoticeView.Downloading(versionLabel = "ZJ1.3", quiet = false, percent = 42)
        assertEquals("有新内容正在更新 · ZJ1.3", noticeText(view, zh))
        assertEquals("Updating content · ZJ1.3", noticeText(view, en))
    }

    @Test
    fun downloadingWithoutLabelStillReadable() {
        assertEquals("有新内容正在更新", noticeText(RolloutNoticeView.Downloading(null, false, null), zh))
    }

    @Test
    fun readyAndDone() {
        assertEquals("新内容已就绪，空闲时自动切换", noticeText(RolloutNoticeView.Ready("ZJ1.3", false), zh))
        assertEquals("已更新到 ZJ1.3", noticeText(RolloutNoticeView.Done("ZJ1.3", false), zh))
    }

    @Test
    fun everyLanguageHasAllThreeLines() {
        for (lang in listOf("zh", "en", "ja", "ko")) {
            val s = GuideStrings.of(lang)
            assertEquals(false, s.rolloutUpdating("ZJ1.3").isBlank())
            assertEquals(false, s.rolloutReady.isBlank())
            assertEquals(false, s.rolloutDone("ZJ1.3").isBlank())
        }
    }
}
