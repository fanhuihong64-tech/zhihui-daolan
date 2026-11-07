package com.zhijing.terminal.kiosk

import android.Manifest
import android.app.Activity
import android.app.ActivityManager
import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.provider.Settings
import com.zhijing.terminal.MainActivity

/** Device Owner 接收器（`adb shell dpm set-device-owner com.zhijing.terminal/.kiosk.ZhijingAdminReceiver`）。 */
class ZhijingAdminReceiver : DeviceAdminReceiver()

/**
 * Kiosk 锁定。只有 Device Owner 才真正锁定：LockTask（禁用 Home / 最近任务 / 通知 / 状态栏）、固定为默认桌面、
 * 关掉锁屏、插电常亮、自动授予运行时权限（Wi‑Fi 扫描、热点配网、U 盘读取）。普通安装只做沉浸全屏（[KioskWindow]），
 * 不调 startLockTask（那会弹「固定屏幕」确认框）。
 */
object KioskPolicy {
    fun admin(context: Context): ComponentName = ComponentName(context, ZhijingAdminReceiver::class.java)

    fun dpm(context: Context): DevicePolicyManager = context.getSystemService(DevicePolicyManager::class.java)

    fun isDeviceOwner(context: Context): Boolean =
        runCatching { dpm(context).isDeviceOwnerApp(context.packageName) }.getOrDefault(false)

    /** 维护菜单里「退出锁定」后，本次进程内不再自动锁回（重启 App 或设备后恢复） */
    @Volatile
    var suspended: Boolean = false

    fun enter(activity: Activity) {
        if (suspended || !isDeviceOwner(activity)) return
        val dpm = dpm(activity)
        val admin = admin(activity)
        val pkg = activity.packageName
        runCatching { dpm.setLockTaskPackages(admin, arrayOf(pkg)) }
        runCatching { dpm.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE) }
        runCatching {
            val home = IntentFilter(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                addCategory(Intent.CATEGORY_DEFAULT)
            }
            dpm.addPersistentPreferredActivity(admin, home, ComponentName(activity, MainActivity::class.java))
        }
        runCatching { dpm.setKeyguardDisabled(admin, true) }
        runCatching { dpm.setStatusBarDisabled(admin, true) }
        runCatching {
            val plugged = BatteryManager.BATTERY_PLUGGED_AC or BatteryManager.BATTERY_PLUGGED_USB or BatteryManager.BATTERY_PLUGGED_WIRELESS
            dpm.setGlobalSetting(admin, Settings.Global.STAY_ON_WHILE_PLUGGED_IN, plugged.toString())
        }
        grantRuntimePermissions(activity)
        val am = activity.getSystemService(ActivityManager::class.java)
        if (am.lockTaskModeState == ActivityManager.LOCK_TASK_MODE_NONE && dpm.isLockTaskPermitted(pkg)) {
            runCatching { activity.startLockTask() }
        }
    }

    /** 维护：退出锁定（停 LockTask、恢复状态栏、取消固定桌面） */
    fun exit(activity: Activity) {
        suspended = true
        runCatching { activity.stopLockTask() }
        if (!isDeviceOwner(activity)) return
        val dpm = dpm(activity)
        val admin = admin(activity)
        runCatching { dpm.setStatusBarDisabled(admin, false) }
        runCatching { dpm.clearPackagePersistentPreferredActivities(admin, activity.packageName) }
    }

    private fun grantRuntimePermissions(context: Context) {
        val dpm = dpm(context)
        val admin = admin(context)
        val perms = buildList {
            add(Manifest.permission.ACCESS_FINE_LOCATION)
            add(Manifest.permission.ACCESS_COARSE_LOCATION)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.NEARBY_WIFI_DEVICES)
                add(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                add(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
        }
        perms.forEach { p ->
            runCatching { dpm.setPermissionGrantState(admin, context.packageName, p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED) }
        }
    }
}
