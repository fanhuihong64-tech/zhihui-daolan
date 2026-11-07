package com.zhijing.core.network

import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/**
 * 终端唯一的 HTTP 客户端工厂。全局共享一个 [OkHttpClient]（连接池、线程池复用）。
 * 设备协议的请求 / 响应类型由 web 契约生成到 `com.zhijing.core.contract.generated`，用 kotlinx.serialization 编解码。
 */
object HttpClients {
    val shared: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }
}
