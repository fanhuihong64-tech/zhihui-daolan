// :app 终端 App：Compose 入口、主题、首次启动流程（启动页 → 联网引导 / 设备码）、Kiosk 基础。
plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.roborazzi)
}

/** 开发签名公钥（keyId ef2bfba6b870c56f）：只给 debug 构建默认信任，release 必须显式传平台发布公钥 */
val DEV_PACKAGE_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="

/** 读构建参数：先 -P 属性，再环境变量；空串当没给 */
fun setting(property: String, env: String): String? =
    (providers.gradleProperty(property).orNull ?: providers.environmentVariable(env).orNull)?.takeIf { it.isNotBlank() }

// ── 版本号（docs/版本与发布规范.md §6）──
// versionName：默认 0.8.0（debug 加 -dev 后缀），发版用 -Pzhijing.versionName=0.8.1。
// versionCode：主版本 × 10,000,000 + 次版本 × 100,000 + git 提交数（上限 99,999），只增不减；
//   -Pzhijing.versionCode= 可直接指定（必须比已发出去的大）。拿不到 git 提交数（浅克隆、源码包）时构建失败，避免发出倒退的版本号。
val zjVersionName: String = setting("zhijing.versionName", "ZJ_VERSION_NAME") ?: "0.8.0"
val zjVersionCode: Int = setting("zhijing.versionCode", "ZJ_VERSION_CODE")?.toInt() ?: run {
    val m = Regex("""^(\d+)\.(\d+)\.\d+""").find(zjVersionName)
        ?: throw GradleException("versionName 应以 主.次.修订 开头：$zjVersionName")
    val commits = runCatching {
        providers.exec {
            commandLine("git", "rev-list", "--count", "HEAD")
            workingDir = rootDir
        }.standardOutput.asText.get().trim().toInt()
    }.getOrNull()
    val shallow = runCatching {
        providers.exec { commandLine("git", "rev-parse", "--is-shallow-repository"); workingDir = rootDir }
            .standardOutput.asText.get().trim() == "true"
    }.getOrDefault(false)
    if (commits == null || shallow) {
        throw GradleException("拿不到完整的 git 提交数（浅克隆或不在 git 仓库里）：请完整克隆，或用 -Pzhijing.versionCode= 指定")
    }
    m.groupValues[1].toInt() * 10_000_000 + m.groupValues[2].toInt() * 100_000 + commits.coerceAtMost(99_999)
}

// ── release 签名：四个值都从 -P 属性或环境变量读，不写进任何文件 ──
// storeFile：zhijing.signing.storeFile / ZJ_ANDROID_KEYSTORE；storePassword：zhijing.signing.storePassword / ZJ_ANDROID_KEYSTORE_PASSWORD；
// keyAlias：zhijing.signing.keyAlias / ZJ_ANDROID_KEY_ALIAS；keyPassword：zhijing.signing.keyPassword / ZJ_ANDROID_KEY_PASSWORD。
// 缺任何一个：debug 构建照常用 debug 签名；release 构建失败——除非显式 -Pzhijing.allowDebugSignedRelease=true
// （只给 CI 冒烟构建用，产物要叫 *-release-debugsigned.apk，不能装到现场）。
val releaseStoreFile = setting("zhijing.signing.storeFile", "ZJ_ANDROID_KEYSTORE")
val releaseStorePassword = setting("zhijing.signing.storePassword", "ZJ_ANDROID_KEYSTORE_PASSWORD")
val releaseKeyAlias = setting("zhijing.signing.keyAlias", "ZJ_ANDROID_KEY_ALIAS")
val releaseKeyPassword = setting("zhijing.signing.keyPassword", "ZJ_ANDROID_KEY_PASSWORD")
val hasReleaseSigning = listOf(releaseStoreFile, releaseStorePassword, releaseKeyAlias, releaseKeyPassword).all { it != null }
val allowDebugSignedRelease = setting("zhijing.allowDebugSignedRelease", "ZJ_ALLOW_DEBUG_SIGNED_RELEASE") == "true"

// 内容包信任的公钥：debug 不给时信任开发公钥；release 必须给，且不能含开发公钥（见 checkReleaseConfig）
val packageKeys: String? = setting("zhijing.packageKeys", "ZJ_PACKAGE_KEYS")

android {
    namespace = "com.zhijing.terminal"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.zhijing.terminal"
        minSdk = 28
        targetSdk = 36
        versionCode = zjVersionCode
        versionName = zjVersionName

        // 服务器地址：构建时默认（-Pzhijing.serverUrl=https://…），为空时终端提示经 U 盘或扫码配网写入（私有化部署常用）
        buildConfigField("String", "ZJ_SERVER_URL", "\"${providers.gradleProperty("zhijing.serverUrl").getOrElse("")}\"")
        // 维护密码（本地占位，后台下发维护码之前用）：-Pzhijing.maintenancePin=，为空时维护入口只显示说明
        // 内容包签名公钥（逗号分隔 base64）：debug 默认是开发密钥（web/tools/package-build keygen，私钥只在开发机 .env）；
        // release 必须用 -Pzhijing.packageKeys= 传平台发布公钥，不传构建失败（docs/内容包格式.md §4）
        buildConfigField("String", "ZJ_PACKAGE_KEYS", "\"${packageKeys ?: DEV_PACKAGE_KEY}\"")
        buildConfigField("String", "ZJ_MAINTENANCE_PIN", "\"${providers.gradleProperty("zhijing.maintenancePin").getOrElse("")}\"")
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseStoreFile!!)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        debug {
            versionNameSuffix = "-dev"
        }
        release {
            isMinifyEnabled = false
            // 正式签名见上方 release 签名说明；只有显式允许时才用 debug 签名出冒烟包
            signingConfig = when {
                hasReleaseSigning -> signingConfigs.getByName("release")
                allowDebugSignedRelease -> signingConfigs.getByName("debug")
                else -> null
            }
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

/**
 * release 构建前的守门：没传内容包公钥（或含开发公钥）、没给正式签名（且没显式允许 debug 签名冒烟包）时直接失败，
 * 不会悄悄打出信任开发密钥或 debug 签名的现场包。debug 构建不受影响。
 */
val checkReleaseConfig = tasks.register("checkReleaseConfig") {
    val keys = packageKeys
    val signing = hasReleaseSigning
    val allowDebug = allowDebugSignedRelease
    val storeExists = releaseStoreFile?.let { file(it).isFile } ?: false
    doLast {
        if (keys == null) {
            throw GradleException("release 构建必须传内容包公钥：-Pzhijing.packageKeys=<base64>[,<base64>]（或环境变量 ZJ_PACKAGE_KEYS）")
        }
        if (keys.split(',').map { it.trim() }.contains(DEV_PACKAGE_KEY)) {
            throw GradleException("release 构建不能信任开发公钥（keyId ef2bfba6b870c56f）：请只传平台发布公钥")
        }
        if (!signing && !allowDebug) {
            throw GradleException(
                "release 构建缺正式签名：设置 ZJ_ANDROID_KEYSTORE / ZJ_ANDROID_KEYSTORE_PASSWORD / ZJ_ANDROID_KEY_ALIAS / ZJ_ANDROID_KEY_PASSWORD" +
                    "（或对应 -Pzhijing.signing.*）；CI 冒烟包才用 -Pzhijing.allowDebugSignedRelease=true",
            )
        }
        if (signing && !storeExists) throw GradleException("签名钥匙文件不存在（ZJ_ANDROID_KEYSTORE 指向的路径）")
    }
}
tasks.configureEach {
    if (name == "preReleaseBuild") dependsOn(checkReleaseConfig)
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
    implementation(libs.timber)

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
