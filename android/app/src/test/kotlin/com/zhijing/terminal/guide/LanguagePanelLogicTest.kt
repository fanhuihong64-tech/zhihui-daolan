package com.zhijing.terminal.guide

import org.junit.Assert.assertEquals
import org.junit.Test

/** 语言入口两种方案的落位与行数据（第七件·5） */
class LanguagePanelLogicTest {
    @Test
    fun `方案一竖屏底部面板横屏侧边面板`() {
        assertEquals(
            LanguagePanelLogic.Placement.BOTTOM,
            LanguagePanelLogic.placement(LanguagePanelLogic.Variant.TOP_BUTTON, portrait = true),
        )
        assertEquals(
            LanguagePanelLogic.Placement.SIDE,
            LanguagePanelLogic.placement(LanguagePanelLogic.Variant.TOP_BUTTON, portrait = false),
        )
    }

    @Test
    fun `方案二竖横屏都用侧边面板`() {
        assertEquals(
            LanguagePanelLogic.Placement.SIDE,
            LanguagePanelLogic.placement(LanguagePanelLogic.Variant.HOME_BUTTON, portrait = true),
        )
        assertEquals(
            LanguagePanelLogic.Placement.SIDE,
            LanguagePanelLogic.placement(LanguagePanelLogic.Variant.HOME_BUTTON, portrait = false),
        )
    }

    @Test
    fun `行数据保持内容包顺序`() {
        assertEquals(
            listOf("zh-Hans", "en", "ja", "ko"),
            LanguagePanelLogic.rows(listOf("zh-Hans", "en", "ja", "ko"), "en"),
        )
    }

    @Test
    fun `内容包没给语种时只列当前语`() {
        assertEquals(listOf("zh-Hans"), LanguagePanelLogic.rows(emptyList(), "zh-Hans"))
    }

    @Test
    fun `当前语不在列表里时补到末尾`() {
        assertEquals(listOf("en", "fr"), LanguagePanelLogic.rows(listOf("en"), "fr"))
    }

    @Test
    fun `本族写法与界面语写法相同时只显示一次`() {
        assertEquals("中文" to null, LanguagePanelLogic.rowLabels("zh-Hans", "zh-Hans"))
        assertEquals("English" to "英文", LanguagePanelLogic.rowLabels("en", "zh-Hans"))
        assertEquals("日本語" to "日文", LanguagePanelLogic.rowLabels("ja", "zh-Hans"))
    }

    @Test
    fun `按钮显示当前语言自己的写法`() {
        assertEquals("中文", LanguagePanelLogic.buttonLabel("zh-Hans"))
        assertEquals("English", LanguagePanelLogic.buttonLabel("en"))
        assertEquals("日本語", LanguagePanelLogic.buttonLabel("ja"))
        assertEquals("한국어", LanguagePanelLogic.buttonLabel("ko"))
    }
}
