plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.yikatong.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.yikatong.app"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
        // 亿卡通线上站点地址，可在设置中修改
        buildConfigField("String", "DEFAULT_URL", "\"https://ac3c30403b410bf20.app.workbuddy.host/?sharecode=7Q3OWHHXMW\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.2")
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("com.google.android.material:material:1.12.0")

    // —— 端侧离线翻译（ML Kit，本地模型，TFLite 自动启用 GPU/NPU 加速）——
    // 首次使用下载语言包（约 30MB/语言），之后完全离线；无 GMS 设备自动回退服务端翻译。
    implementation("com.google.mlkit:translate:17.0.3")
    implementation("com.google.mlkit:language-id:17.0.6")

    // —— 可选：本地大模型推理（llama.cpp Android 移植），留作后续迭代 ——
    // implementation("com.github.ggerganov:llama.cpp:master-SNAPSHOT") { isTransitive = false }
}
