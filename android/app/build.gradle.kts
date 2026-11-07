// :app 终端 App：Compose 入口、主题、首次启动流程（启动页 → 联网引导 / 设备码）、Kiosk 基础。
plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.roborazzi)
}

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
