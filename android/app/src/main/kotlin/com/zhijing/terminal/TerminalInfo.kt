package com.zhijing.terminal

import com.zhijing.hal.DeviceHardware
import com.zhijing.hal.ScreenInfo

/** 设备码页、联网引导页底部显示的终端信息（均为本机真实读数）。 */
data class TerminalInfo(
    val model: String,
    val androidRelease: String,
    val resolution: String,
    val appVersion: String,
) {
    companion object {
        fun from(hardware: DeviceHardware, screen: ScreenInfo, appVersion: String) = TerminalInfo(
            model = hardware.displayName,
            androidRelease = "Android ${hardware.androidRelease}",
            resolution = "${screen.widthPx}×${screen.heightPx}",
            appVersion = appVersion,
        )
    }
}
