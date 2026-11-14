package com.zhijing.terminal

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.zjButtonGeometry
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * 禁用按钮与次按钮必须一眼分开：禁用是平的（无厚度、无影、非胶囊、点了不触发），
 * 次按钮是有厚度的实心胶囊。几何由 [zjButtonGeometry] 给，交互由 Compose 语义验。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [35])
class ZjButtonStateTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun disabledButtonIsFlatAndSecondaryHasEdge() {
        val disabled = zjButtonGeometry(enabled = false, active = false)
        assertEquals("禁用按钮不画底部暗边", 0.dp, disabled.edge)
        assertEquals("禁用按钮不投影", 0.dp, disabled.shadow)
        assertFalse("禁用按钮不是胶囊（与次按钮形状分开）", disabled.pill)

        val secondary = zjButtonGeometry(enabled = true, active = false)
        assertEquals("次按钮有 2dp 厚度", 2.dp, secondary.edge)
        assertTrue("次按钮是实心胶囊", secondary.pill)

        val pressed = zjButtonGeometry(enabled = true, active = true)
        assertEquals("按下时暗边消失（沉下去）", 0.dp, pressed.edge)
    }

    @Test
    fun disabledButtonDoesNotRespondAndSecondaryDoes() {
        var primary = 0
        var secondary = 0
        compose.setContent {
            TerminalTheme {
                androidx.compose.foundation.layout.Column {
                    ZjButton(ZjButtonVariant.Primary, onClick = { primary++ }, enabled = false) {
                        ZjButtonLabel("禁用")
                    }
                    ZjButton(ZjButtonVariant.Secondary, onClick = { secondary++ }) {
                        ZjButtonLabel("次按钮")
                    }
                }
            }
        }
        compose.onNodeWithText("禁用").assertIsNotEnabled().performClick()
        compose.onNodeWithText("次按钮").assertIsEnabled().performClick()
        compose.waitForIdle()
        assertEquals("禁用按钮点击不触发", 0, primary)
        assertEquals("次按钮点击触发", 1, secondary)
    }
}

