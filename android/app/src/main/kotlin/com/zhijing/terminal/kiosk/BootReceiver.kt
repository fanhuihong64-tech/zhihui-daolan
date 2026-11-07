package com.zhijing.terminal.kiosk

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.zhijing.terminal.MainActivity

/**
 * 开机 / 升级后拉起导览界面。
 * Android 10+ 限制后台启动 Activity：作为默认桌面（HOME）或 Device Owner 时不受限，这是终端的正式装机方式；
 * 普通安装时这里的拉起可能被系统拦截，届时由 HOME 角色兜底。
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> {
                val launch = Intent(context, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                runCatching { context.startActivity(launch) }
                // 开机广播可以启动前台服务：看门狗随后接管拉起
                WatchdogService.start(context)
            }
        }
    }
}
