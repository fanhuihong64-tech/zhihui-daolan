package com.zhijing.terminal.device

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 本地配置变更判定（第七件·11）：变了才补发心跳对账，读不到值不误报 */
class ConfigChangeTest {
    @Test
    fun `没变不报`() {
        assertFalse(ConfigChange.changed(0.5f, 0.5f))
        assertFalse(ConfigChange.changed(0f, 0f))
        assertFalse(ConfigChange.changed(1f, 1f))
    }

    @Test
    fun `变了就报`() {
        assertTrue(ConfigChange.changed(0.5f, 0.6f))
        assertTrue(ConfigChange.changed(0.6f, 0.5f))
        assertTrue(ConfigChange.changed(0f, 0.04f))
    }

    @Test
    fun `容差内的小数抖动不报`() {
        assertFalse(ConfigChange.changed(0.5f, 0.5005f))
    }

    @Test
    fun `任一侧读不到不报`() {
        assertFalse(ConfigChange.changed(null, 0.5f))
        assertFalse(ConfigChange.changed(0.5f, null))
        assertFalse(ConfigChange.changed(null, null))
    }

    @Test
    fun `首次读到 null 也必报`() {
        // 还没有基线（last = null）：哪怕这次也读不到值，先给服务端报一个对账起点
        assertTrue(ConfigChange.shouldReport(null, null))
    }

    @Test
    fun `首次有值必报`() {
        assertTrue(ConfigChange.shouldReport(null, 0.5f))
        assertTrue(ConfigChange.shouldReport(null, 0f))
    }

    @Test
    fun `有基线后回到变化口径`() {
        assertFalse(ConfigChange.shouldReport(0.5f, 0.5f))
        assertFalse(ConfigChange.shouldReport(0.5f, 0.5005f))
        assertFalse(ConfigChange.shouldReport(0.5f, null))
        assertTrue(ConfigChange.shouldReport(0.5f, 0.6f))
    }
}
