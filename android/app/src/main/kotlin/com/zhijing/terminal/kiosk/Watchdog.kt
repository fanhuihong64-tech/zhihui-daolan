package com.zhijing.terminal.kiosk

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.zhijing.terminal.MainActivity
import com.zhijing.terminal.R

/**
 * 看门狗（docs/历史/M1-实施计划.md §9.2：杀进程 5 秒内拉起）：
 * - 独立进程 `:watchdog` 里的前台服务，每 [CHECK_MS] 看一次主进程在不在，不在就拉起导览界面；
 * - 另设每分钟一次的闹钟兜底把看门狗自己拉起来（前台服务被系统回收时）。
 * Android 10+ 后台启动界面受限：Device Owner 与默认桌面不受限，这是终端的正式装机方式；普通安装时拉起可能被系统拦截。
 */
class WatchdogService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val check = object : Runnable {
        override fun run() {
            if (!mainProcessAlive()) launchMain(this@WatchdogService)
            handler.postDelayed(this, CHECK_MS)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            notification(),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0,
        )
        handler.postDelayed(check, CHECK_MS)
        scheduleKeepAlive(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onDestroy() {
        handler.removeCallbacks(check)
        super.onDestroy()
    }

    private fun mainProcessAlive(): Boolean {
        val am = getSystemService(ActivityManager::class.java)
        return am.runningAppProcesses.orEmpty().any { it.processName == packageName }
    }

    private fun notification(): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.watchdog_channel), NotificationManager.IMPORTANCE_MIN))
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle(getString(R.string.watchdog_title))
            .setOngoing(true)
            .build()
    }

    companion object {
        const val CHECK_MS = 3_000L
        private const val NOTIFICATION_ID = 7301
        private const val CHANNEL = "zj_watchdog"
        private const val KEEPALIVE_MS = 60_000L

        fun start(context: Context) {
            runCatching { ContextCompat.startForegroundService(context, Intent(context, WatchdogService::class.java)) }
        }

        fun launchMain(context: Context) {
            val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            runCatching { context.startActivity(intent) }
        }

        @SuppressLint("ScheduleExactAlarm")
        fun scheduleKeepAlive(context: Context) {
            val am = context.getSystemService(AlarmManager::class.java)
            val pending = PendingIntent.getBroadcast(
                context,
                1,
                Intent(context, WatchdogAlarmReceiver::class.java),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val at = SystemClock.elapsedRealtime() + KEEPALIVE_MS
            // 精确闹钟广播可以在后台启动前台服务；没有精确闹钟权限时退到普通闹钟（拉起服务可能被系统拒绝，主进程仍由 HOME 角色兜底）
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()) {
                am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pending)
            } else {
                am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pending)
            }
        }
    }
}

/** 每分钟一次：确保看门狗在跑，并排下一次 */
class WatchdogAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        WatchdogService.start(context)
        WatchdogService.scheduleKeepAlive(context)
    }
}
