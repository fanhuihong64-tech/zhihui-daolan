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
}
