// :core 终端核心：设计 token、契约生成类型、网络、存储、设备身份、激活与离线包接口。不依赖 :app / :hal。
plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "com.zhijing.core"
    compileSdk = 37
    defaultConfig {
        minSdk = 28
        consumerProguardFiles("consumer-rules.pro")
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint {
        abortOnError = true
        warningsAsErrors = false
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion", "OldTargetApi")
    }
}

dependencies {
    // ZjTokens.kt（tokens 生成物）只引用 Compose 的值类型（Color / dp / sp / 曲线），没有 @Composable，所以不挂 Compose 编译器插件
    api(platform(libs.compose.bom))
    api(libs.compose.ui.graphics)
    api(libs.compose.ui.unit)
    api(libs.compose.ui.text)
    api(libs.compose.animation.core)
    api(libs.kotlinx.coroutines.android)
    // 协议类型（JsonObject）、OkHttpClient 出现在 :core 的公开接口里，所以以 api 暴露给 :app
    api(libs.kotlinx.serialization.json)
    api(libs.okhttp)
    api(libs.androidx.datastore.core)
    implementation(libs.androidx.datastore.preferences)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
}
