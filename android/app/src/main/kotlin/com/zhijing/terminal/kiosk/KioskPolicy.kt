package com.zhijing.terminal.kiosk

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context

/** Device Owner 接收器（`adb shell dpm set-device-owner com.zhijing.terminal/.kiosk.ZhijingAdminReceiver`）。 */
class ZhijingAdminReceiver : DeviceAdminReceiver()

/** Device Owner 判定与常用组件。 */
object KioskPolicy {
    fun admin(context: Context): ComponentName = ComponentName(context, ZhijingAdminReceiver::class.java)

    fun dpm(context: Context): DevicePolicyManager = context.getSystemService(DevicePolicyManager::class.java)

    fun isDeviceOwner(context: Context): Boolean =
        runCatching { dpm(context).isDeviceOwnerApp(context.packageName) }.getOrDefault(false)
}
