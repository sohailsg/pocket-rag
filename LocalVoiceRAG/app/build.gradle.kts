plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.localvoicerag"
    compileSdk = 36
    ndkVersion = "27.3.13750724"

    defaultConfig {
        applicationId = "com.localvoicerag"
        minSdk = 31
        targetSdk = 35
        versionCode = 1
        versionName = "0.1"
        externalNativeBuild {
            cmake {
                // llama.cpp is unusably slow without optimisation, so native code is always built in Release.
                arguments += listOf("-DCMAKE_BUILD_TYPE=Release", "-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON")
                targets += listOf("llama_jni", "sqlite_vec")
            }
        }
    }

    // One APK per ABI keeps each download under 50 MB. Models are never bundled.
    splits {
        abi {
            isEnable = true
            reset()
            include("arm64-v8a", "x86_64")
            isUniversalApk = false
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    // Compress native libraries inside the APK (smaller download; Android extracts them at install).
    packaging {
        jniLibs.useLegacyPackaging = true
        // We ship arm64-v8a and x86_64 only. The other ABIs in these AARs would also clash with each other.
        jniLibs.excludes += listOf("lib/x86/**", "lib/armeabi-v7a/**")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.06.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.12.4")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.10.0")
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")

    implementation("com.squareup.okhttp3:okhttp:5.3.2")
    implementation("com.squareup.okhttp3:okhttp-coroutines:5.3.2")
    implementation("org.apache.commons:commons-compress:1.28.0") // the TTS and wake-word bundles are .tar.bz2

    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.28.0")
    // The "static-link-onnxruntime" build carries its own ONNX Runtime inside libsherpa-onnx-jni.so, so it does not
    // collide with onnxruntime-android above. Do not upgrade to sherpa-onnx 2.x: it dropped the Piper phonemizer.
    implementation(files("libs/sherpa-onnx-static-link-onnxruntime-1.13.8.aar"))

    // SQLite that can load extensions (Android's own cannot), for sqlite-vec.
    implementation("androidx.sqlite:sqlite-bundled:2.6.2")

    testImplementation("junit:junit:4.13.2")
}
