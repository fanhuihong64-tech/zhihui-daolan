package com.zhijing.core.assist

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BoardCatalogTest {
    private fun key(p: BoardProps) = BoardCatalog.identify(p).key

    @Test
    fun rockchipByPlatformWhenHardwareIsGeneric() {
        assertEquals("rk3568", key(BoardProps(hardware = "rk30board", platform = "rk3568")))
        assertEquals("rk3566", key(BoardProps(hardware = "rk30board", board = "rk3566_r", platform = "rk356x")))
        assertEquals("rk3588", key(BoardProps(socModel = "RK3588", platform = "rk3588")))
        assertEquals("rk3588", key(BoardProps(platform = "rk3588s")))
        assertEquals("rk3399", key(BoardProps(hardware = "rk3399")))
    }

    @Test
    fun socModelWinsOverPlatform() {
        val b = BoardCatalog.identify(BoardProps(socModel = "A311D", platform = "g12b"))
        assertEquals("amlogic-a311d", b.key)
        assertEquals("a311d", b.soc)
        assertTrue(b.notes.isNotEmpty())
    }

    @Test
    fun allwinnerCodenames() {
        assertEquals("allwinner-h616", key(BoardProps(hardware = "sun50iw9p1", platform = "apollo")))
        assertEquals("allwinner-h6", key(BoardProps(hardware = "sun50iw6p1")))
        assertEquals("allwinner-a133", key(BoardProps(hardware = "sun50iw10p1")))
        assertEquals("allwinner-t507", key(BoardProps(board = "t507-evb")))
        // h616 不能被短别名 h6 抢走
        assertEquals("allwinner-h616", key(BoardProps(product = "h616")))
    }

    @Test
    fun amlogicPlatforms() {
        assertEquals("amlogic-s905x3", key(BoardProps(platform = "sm1")))
        assertEquals("amlogic-s905x4", key(BoardProps(socModel = "S905X4")))
        assertEquals("amlogic-s922x", key(BoardProps(socModel = "S922X", platform = "g12b")))
        assertEquals("amlogic-g12b", key(BoardProps(platform = "g12b")))
    }

    @Test
    fun unknownBoardKeepsWhatWasRead() {
        val b = BoardCatalog.identify(BoardProps(hardware = "qcom", platform = "msm8953"))
        assertNull(b.key)
        assertNull(b.name)
        assertEquals("msm8953", b.soc)
        assertTrue(b.notes.isEmpty())
        assertNull(BoardCatalog.identify(BoardProps()).soc)
        assertNull(BoardCatalog.identify(BoardProps(socModel = "unknown")).soc)
    }

    @Test
    fun everyEntryHasNotesAndSource() {
        val keys = BoardCatalog.entries.map { it.key }
        assertEquals(keys.toSet().size, keys.size)
        for (k in listOf("rk3588", "rk3568", "rk3566", "rk3399")) assertTrue(k in keys)
        assertTrue(BoardCatalog.entries.any { it.vendor == "allwinner" })
        assertTrue(BoardCatalog.entries.any { it.vendor == "amlogic" })
        BoardCatalog.entries.forEach {
            assertTrue(it.key, it.notes.isNotEmpty())
            assertTrue(it.key, it.source.isNotBlank())
        }
    }
}
