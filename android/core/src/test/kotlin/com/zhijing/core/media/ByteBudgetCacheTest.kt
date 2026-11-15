package com.zhijing.core.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** 图片缓存按字节淘汰：超上限先丢最久未用的；单条超上限只解不缓存。 */
class ByteBudgetCacheTest {

    private class Blob(val bytes: Int)

    private fun cache(max: Int) = ByteBudgetCache<String, Blob>(max) { it.bytes }

    @Test
    fun `放进去取出来`() {
        val c = cache(1000)
        val a = Blob(300)
        assertTrue(c.put("a", a))
        assertSame(a, c.get("a"))
        assertEquals(300, c.usedBytes)
        assertEquals(1, c.size)
    }

    @Test
    fun `超出上限时按最久未用淘汰`() {
        val c = cache(1000)
        val a = Blob(400)
        val b = Blob(400)
        val d = Blob(400)
        c.put("a", a)
        c.put("b", b)
        // a 被访问过，b 变成最久未用
        c.get("a")
        c.put("d", d)
        assertSame(a, c.get("a"))
        assertSame(d, c.get("d"))
        assertNull(c.get("b"))
        assertEquals(800, c.usedBytes)
    }

    @Test
    fun `同一个 key 覆盖时字节数不重复累计`() {
        val c = cache(1000)
        c.put("a", Blob(300))
        c.put("a", Blob(500))
        assertEquals(500, c.usedBytes)
        assertEquals(1, c.size)
    }

    @Test
    fun `单条超过总上限只解不缓存`() {
        val c = cache(500)
        assertFalse(c.put("huge", Blob(800)))
        assertNull(c.get("huge"))
        assertEquals(0, c.usedBytes)
    }

    @Test
    fun `单条超上限不缓存也不赶走别的`() {
        val c = cache(500)
        c.put("a", Blob(400))
        assertFalse(c.put("huge", Blob(800)))
        // 一张图太大就只解不存，不为了它把还能用的图扔掉
        assertSame(c.get("a"), c.get("a"))
        assertEquals(400, c.usedBytes)
    }

    @Test
    fun `精确到字节边界`() {
        val c = cache(1000)
        assertTrue(c.put("a", Blob(600)))
        assertTrue(c.put("b", Blob(400)))
        assertEquals(1000, c.usedBytes)
        assertEquals(2, c.size)
        c.put("d", Blob(1))
        assertEquals(401, c.usedBytes)
        assertNull(c.get("a"))
    }

    @Test
    fun `删除与清空`() {
        val c = cache(1000)
        c.put("a", Blob(300))
        c.put("b", Blob(300))
        c.remove("a")
        assertEquals(300, c.usedBytes)
        assertNull(c.get("a"))
        c.clear()
        assertEquals(0, c.usedBytes)
        assertEquals(0, c.size)
    }

    @Test
    fun `上限为零时什么都不留`() {
        val c = cache(0)
        assertFalse(c.put("a", Blob(1)))
        assertNull(c.get("a"))
    }
}
