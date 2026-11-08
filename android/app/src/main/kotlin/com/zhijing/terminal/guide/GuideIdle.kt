package com.zhijing.terminal.guide

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * 「现在没人在用」（网络下发选了「空闲时切换」时，等它为 true 再切换内容）：
 * 屏保中，或主界面干净（首页、默认语言、没有选中与搜索）且无操作满 [QUIET_MS]。
 * 导览界面不在（还没内容、维护页等）时也算空闲。
 */
object GuideIdle {
    const val QUIET_MS = 10_000L
    private val _atRest = MutableStateFlow(true)
    val atRest: StateFlow<Boolean> = _atRest.asStateFlow()

    internal fun set(value: Boolean) {
        _atRest.value = value
    }

    fun isIdle(): Boolean = _atRest.value
}
