package com.zhijing.terminal.device

import android.app.Activity
import kotlinx.coroutines.flow.MutableStateFlow
import java.lang.ref.WeakReference

/**
 * 屏幕的软控制：关屏 = 全屏黑色遮罩 + 窗口亮度降到最低（不依赖 Device Owner，也不让系统进入休眠导致长连接被挂起）；
 * 窗口亮度用于没有系统亮度权限时的兜底。真正切断背光走主板 SDK（hal 适配）。
 */
object ScreenControl {
    val screenOff = MutableStateFlow(false)

    /** 0..1；null 跟随系统亮度 */
    val windowBrightness = MutableStateFlow<Float?>(null)
}

/** 当前前台的终端界面（截屏用自身窗口，不需要录屏权限）。 */
object CurrentActivity {
    @Volatile
    private var ref: WeakReference<Activity>? = null

    fun set(activity: Activity?) {
        ref = activity?.let { WeakReference(it) }
    }

    fun get(): Activity? = ref?.get()?.takeIf { !it.isFinishing && !it.isDestroyed }
}
