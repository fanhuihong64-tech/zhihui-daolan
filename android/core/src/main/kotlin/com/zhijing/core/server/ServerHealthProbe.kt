package com.zhijing.core.server

import com.zhijing.core.network.HttpClients
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException

/** 健康检查结果。[Fail.reason] 是给现场看的大白话原因。 */
sealed interface ServerHealthResult {
    data object Ok : ServerHealthResult
    data class Fail(val reason: String) : ServerHealthResult
}

/**
 * 「服务器设置」用的健康检查：请求 `<地址>/healthz`（web 端存活探针，返回 `{"status":"ok"}`），
 * 200 且响应体像知径服务器才算通。测试连接与保存前各跑一次；超时 [timeoutMs]。
 */
class ServerHealthProbe(
    private val http: OkHttpClient = HttpClients.shared,
    private val timeoutMs: Long = 8_000,
) {
    suspend fun check(apiBase: String): ServerHealthResult = withContext(Dispatchers.IO) {
        val client = http.newBuilder().callTimeout(timeoutMs, TimeUnit.MILLISECONDS).build()
        try {
            val res = client.newCall(
                okhttp3.Request.Builder()
                    .url(apiBase.trimEnd('/') + "/healthz")
                    .header("Accept", "application/json")
                    .build(),
            ).execute()
            res.use { r ->
                val body = runCatching { r.body?.string() }.getOrNull().orEmpty()
                when {
                    !r.isSuccessful -> ServerHealthResult.Fail("连上了，但服务器回应不正常（HTTP ${r.code}），不是可用的知径服务器")
                    !looksLikeZhijing(body) -> ServerHealthResult.Fail("连上了一台服务器，但不是知径服务器")
                    else -> ServerHealthResult.Ok
                }
            }
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            ServerHealthResult.Fail(
                when (e) {
                    is SSLException -> "证书不对（HTTPS 证书无效、过期或不被信任），请检查服务器证书"
                    is UnknownHostException -> "找不到这个地址，请检查有没有写错"
                    is ConnectException -> "连不上（端口没开或被防火墙拦了）"
                    is SocketTimeoutException -> "连接超时，请检查地址和网络"
                    else -> "连不上，请检查地址和网络"
                },
            )
        }
    }

    /**
     * 局域网自动发现用：`<地址>/healthz` 通过返回往返毫秒，不通或不像知径返回 null。
     * 判定与 [check] 同一套，只是不区分原因、超时更短（发现要把几十上百个地址都过一遍）。
     */
    suspend fun measure(apiBase: String, timeoutMs: Long = 2_000): Long? = withContext(Dispatchers.IO) {
        val started = System.nanoTime()
        val client = http.newBuilder().callTimeout(timeoutMs, TimeUnit.MILLISECONDS).build()
        try {
            val res = client.newCall(
                okhttp3.Request.Builder()
                    .url(apiBase.trimEnd('/') + "/healthz")
                    .header("Accept", "application/json")
                    .build(),
            ).execute()
            res.use { r ->
                val body = runCatching { r.body?.string() }.getOrNull().orEmpty()
                if (r.isSuccessful && looksLikeZhijing(body)) {
                    (System.nanoTime() - started) / 1_000_000
                } else {
                    null
                }
            }
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            null
        }
    }

    /** 知径服务器的存活探针长这样：`{"status":"ok"}` */
    private fun looksLikeZhijing(body: String): Boolean = body.contains("status") && body.contains("ok")
}
