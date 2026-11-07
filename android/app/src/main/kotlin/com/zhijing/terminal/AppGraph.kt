package com.zhijing.terminal

import android.content.Context
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.preferencesDataStoreFile
import com.zhijing.core.activation.ActivationClient
import com.zhijing.core.activation.NotConfiguredActivationClient
import com.zhijing.core.device.DeviceIdentityRepository
import com.zhijing.hal.DefaultDisplayAudioController
import com.zhijing.hal.DefaultNetworkMonitor
import com.zhijing.hal.DefaultScreenInfoProvider
import com.zhijing.hal.DeviceHardware
import com.zhijing.hal.DisplayAudioController
import com.zhijing.hal.NetworkMonitor
import com.zhijing.hal.PowerScheduler
import com.zhijing.hal.ScreenInfoProvider
import com.zhijing.hal.UnsupportedPowerScheduler

/** 手工依赖组装（模块少，暂不引入 DI 框架）。整个进程一份，由 [ZhijingApplication] 持有。 */
class AppGraph(context: Context) {
    private val app = context.applicationContext

    val networkMonitor: NetworkMonitor = DefaultNetworkMonitor(app)
    val screenInfo: ScreenInfoProvider = DefaultScreenInfoProvider(app)
    val displayAudio: DisplayAudioController = DefaultDisplayAudioController(app)
    val powerScheduler: PowerScheduler = UnsupportedPowerScheduler()
    val identityRepository = DeviceIdentityRepository(
        PreferenceDataStoreFactory.create { app.preferencesDataStoreFile(DeviceIdentityRepository.STORE_NAME) },
    )

    /** 激活服务在 M1（设备网关）接入；之前如实显示「等待连接激活服务」 */
    val activationClient: ActivationClient = NotConfiguredActivationClient

    fun terminalInfo(): TerminalInfo = TerminalInfo.from(DeviceHardware.current(), screenInfo.current(), BuildConfig.VERSION_NAME)
}
