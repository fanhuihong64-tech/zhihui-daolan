package com.zhijing.terminal

import android.app.Application
import com.zhijing.terminal.kiosk.CrashRestarter
import com.zhijing.terminal.log.TerminalLogs

class ZhijingApplication : Application() {
    val graph: AppGraph by lazy { AppGraph(this) }

    /** 由 MainActivity 启动（Robolectric 截图测试不经过它，避免在 JVM 上触碰 Keystore） */
    val controller: TerminalController by lazy { TerminalController(this, graph) }

    override fun onCreate() {
        super.onCreate()
        TerminalLogs.install(this)
        CrashRestarter.install(this)
    }
}
