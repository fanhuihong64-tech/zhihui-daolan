package com.zhijing.core.activation

import com.zhijing.core.device.DeviceIdentity
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds

/** 激活状态。 */
sealed interface ActivationState {
    /** 还没问过 */
    data object Unknown : ActivationState

    /** 激活服务还没有接入（后端设备网关在 M1），终端如实显示等待 */
    data object ServiceUnavailable : ActivationState

    /** 服务可达，等待后台在「设备」里输入设备码 */
    data object Pending : ActivationState

    /** 已绑定到某个项目的设备位 */
    data class Activated(val projectName: String) : ActivationState

    data class Failed(val reason: String) : ActivationState
}

/** 激活接口抽象。M1 由设备网关长连接实现（后台激活秒级响应），这里先定接口。 */
interface ActivationClient {
    suspend fun check(identity: DeviceIdentity): ActivationState
}

/** 尚未配置激活服务时的实现：不伪造任何结果，始终报告服务不可用。 */
object NotConfiguredActivationClient : ActivationClient {
    override suspend fun check(identity: DeviceIdentity): ActivationState = ActivationState.ServiceUnavailable
}

/** 轮询直到激活成功。长连接实现到位后，轮询只作为兜底。 */
fun ActivationClient.pollUntilActivated(
    identity: DeviceIdentity,
    interval: Duration = 5.seconds,
): Flow<ActivationState> = flow {
    while (true) {
        val state = runCatching { check(identity) }
            .getOrElse { ActivationState.Failed(it.message ?: it::class.java.simpleName) }
        emit(state)
        if (state is ActivationState.Activated) break
        delay(interval)
    }
}
