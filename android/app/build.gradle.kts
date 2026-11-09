// :app 终端 App：Compose 入口、主题、首次启动流程（启动页 → 联网引导 / 设备码）、Kiosk 基础。
plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.roborazzi)
}

/** 开发签名公钥（keyId ef2bfba6b870c56f） */
val DEV_PACKAGE_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="

android {
    namespace = "com.zhijing.terminal"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.zhijing.terminal"
        minSdk = 28
        targetSdk = 36
        versionCode = 1
        versionName = "0.2.0-dev"

        // 服务器地址：构建时默认（-Pzhijing.serverUrl=https://…），为空时终端提示经 U 盘或扫码配网写入（私有化部署常用）
        buildConfigField("String", "ZJ_SERVER_URL", "\"${providers.gradleProperty("zhijing.serverUrl").getOrElse("")}\"")
        // 维护密码（本地占位，后台下发维护码之前用）：-Pzhijing.maintenancePin=，为空时维护入口只显示说明
        // 内容包签名公钥（逗号分隔 base64）：默认是开发密钥（web/tools/package-build keygen，私钥只在开发机 .env），
        // 正式发布用 -Pzhijing.packageKeys= 换成平台发布密钥（docs/内容包格式.md §4）
        buildConfigField("String", "ZJ_PACKAGE_KEYS", "\"${providers.gradleProperty("zhijing.packageKeys").getOrElse(DEV_PACKAGE_KEY)}\"")
        buildConfigField("String", "ZJ_MAINTENANCE_PIN", "\"${providers.gradleProperty("zhijing.maintenancePin").getOrElse("")}\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // 正式签名留到发布流程（docs/版本与发布规范.md）；在此之前 release 包用 debug 签名，只用于装机验证
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
        }
    }
    lint {
        abortOnError = true
        warningsAsErrors = false
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion", "OldTargetApi")
    }
}

dependencies {
    implementation(project(":core"))
    implementation(project(":hal"))

    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.foundation)
    implementation(libs.compose.animation)
    implementation(libs.compose.ui.tooling.preview)
    debugImplementation(libs.compose.ui.tooling)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.core.splashscreen)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.zxing.core)
    implementation(libs.maplibre.android)
    implementation(libs.media3.exoplayer)
    implementation(libs.stream.webrtc.android)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)

    testImplementation(libs.junit)
    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    testImplementation(libs.roborazzi.junit.rule)
    testImplementation(libs.kotlinx.coroutines.test)
    debugImplementation(libs.compose.ui.test.manifest)
}
