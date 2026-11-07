package com.zhijing.hal

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import java.net.Inet4Address

/** 当前默认网络走的是哪种链路。 */
enum class Transport { NONE, WIFI, ETHERNET, CELLULAR, OTHER }

/**
 * 网络状态。
 *
 * [online] 只看系统是否给了 INTERNET 能力：国内很多系统的连通性检测不可靠，VALIDATED 单独放在 [validated]，
 * 由上层决定要不要以它为准。
 */
data class NetworkStatus(
    val transport: Transport,
    val online: Boolean,
    val validated: Boolean,
    val ipv4: String?,
) {
    companion object {
        val Offline = NetworkStatus(Transport.NONE, online = false, validated = false, ipv4 = null)
    }
}

interface NetworkMonitor {
    /** 立即发一次当前值，之后每次变化再发。 */
    val status: Flow<NetworkStatus>
}

class DefaultNetworkMonitor(context: Context) : NetworkMonitor {
    private val cm = context.getSystemService(ConnectivityManager::class.java)

    override val status: Flow<NetworkStatus> = callbackFlow {
        fun snapshot(network: Network?): NetworkStatus {
            if (network == null) return NetworkStatus.Offline
            val caps = cm.getNetworkCapabilities(network) ?: return NetworkStatus.Offline
            return toStatus(caps, cm.getLinkProperties(network))
        }

        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                trySend(toStatus(caps, cm.getLinkProperties(network)))
            }

            override fun onLinkPropertiesChanged(network: Network, lp: LinkProperties) {
                trySend(snapshot(network))
            }

            override fun onLost(network: Network) {
                trySend(snapshot(cm.activeNetwork))
            }
        }
        trySend(snapshot(cm.activeNetwork))
        cm.registerDefaultNetworkCallback(callback)
        awaitClose { cm.unregisterNetworkCallback(callback) }
    }.distinctUntilChanged()

    private fun toStatus(caps: NetworkCapabilities, lp: LinkProperties?): NetworkStatus {
        val transport = when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> Transport.ETHERNET
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> Transport.WIFI
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> Transport.CELLULAR
            else -> Transport.OTHER
        }
        val ipv4 = lp?.linkAddresses?.map { it.address }?.firstOrNull { it is Inet4Address }?.hostAddress
        return NetworkStatus(
            transport = transport,
            online = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET),
            validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED),
            ipv4 = ipv4,
        )
    }
}
