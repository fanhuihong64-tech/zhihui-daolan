package com.zhijing.terminal

import android.app.Application
import com.zhijing.terminal.kiosk.CrashRestarter

class ZhijingApplication : Application() {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        CrashRestarter.install(this)
        graph = AppGraph(this)
    }
}
