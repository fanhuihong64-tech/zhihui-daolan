package com.zhijing.terminal

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.zhijing.hal.DeviceHardware
import com.zhijing.hal.ScreenInfo

/** 设备码页、联网引导页、维护页显示的终端信息（均为本机真实读数）。 */
data class TerminalInfo(
    val model: String,
    val androidRelease: String,
    val resolution: String,
    /** App 版本：「versionName (versionCode)」，与心跳上报的一致 */
    val appVersion: String,
    /** 当前内容版本「v<发布序号>」；还没装内容为 null */
    val contentVersion: String? = null,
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

/** 页面角落的版本行：「App 0.8.0 (800452) · 内容 v3」；还没装内容包时如实写「内容 未下载」 */
@Composable
fun TerminalInfo.versionLine(): String =
    stringResource(
        R.string.info_version_line,
        appVersion,
        contentVersion ?: stringResource(R.string.info_content_missing),
    )

/** App 版本标签（心跳、注册、界面共用）：versionName + versionCode，后台据此区分同名的不同构建 */
object AppVersion {
    val label: String get() = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})"
}
