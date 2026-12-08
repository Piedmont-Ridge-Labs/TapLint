plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "dev.taplint.sandbox"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.taplint.sandbox"
        minSdk = 26
        targetSdk = 35
        versionCode = 418
        versionName = "2.4.1"
        buildConfigField("boolean", "CLEAN_MODE", "false")
    }

    buildTypes {
        create("cleanDebug") {
            initWith(getByName("debug"))
            applicationIdSuffix = ".clean"
            matchingFallbacks += listOf("debug")
            buildConfigField("boolean", "CLEAN_MODE", "true")
        }
        release {
            isMinifyEnabled = false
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
        compose = true
        buildConfig = true
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2025.05.00")
    implementation(composeBom)

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
}
