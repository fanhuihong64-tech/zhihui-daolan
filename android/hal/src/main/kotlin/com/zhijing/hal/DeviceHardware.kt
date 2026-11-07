package com.zhijing.hal

import android.os.Build

/** 设备码页与上报用的硬件描述（不含需要特权的序列号）。 */
data class DeviceHardware(
    val manufacturer: String,
    val model: String,
    val androidRelease: String,
    val sdkInt: Int,
) {
    val displayName: String
        get() = if (model.startsWith(manufacturer, ignoreCase = true)) model else "$manufacturer $model"

    companion object {
        fun current() = DeviceHardware(
            manufacturer = Build.MANUFACTURER.orEmpty(),
            model = Build.MODEL.orEmpty(),
            androidRelease = Build.VERSION.RELEASE.orEmpty(),
            sdkInt = Build.VERSION.SDK_INT,
        )
    }
}
