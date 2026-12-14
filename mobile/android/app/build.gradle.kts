import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Release signing. Put the upload keystore details in android/key.properties
// (git-ignored, never commit it):
//   storePassword=...
//   keyPassword=...
//   keyAlias=upload
//   storeFile=/absolute/path/to/upload-keystore.jks
// Without that file, release builds fall back to the debug key so
// `flutter run --release` still works, but Play will reject the bundle.
val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
val hasReleaseKey = keystorePropertiesFile.exists()
if (hasReleaseKey) {
    keystoreProperties.load(FileInputStream(keystorePropertiesFile))
} else if (gradle.startParameter.taskNames.any { it.contains("bundleRelease", ignoreCase = true) }) {
    // An app bundle is only for Play, and Play rejects debug-signed bundles.
    throw GradleException("android/key.properties is missing. See mobile/RELEASE.md before building an app bundle.")
}

fun keyProp(name: String): String =
    keystoreProperties.getProperty(name)?.takeIf { it.isNotBlank() }
        ?: throw GradleException("android/key.properties: '$name' is missing")

// storeFile may use ~ or a path relative to android/ (where key.properties lives).
fun keystoreFile(): File {
    val raw = keyProp("storeFile")
    val expanded = if (raw.startsWith("~")) System.getProperty("user.home") + raw.substring(1) else raw
    val f = File(expanded).let { if (it.isAbsolute) it else rootProject.file(expanded) }
    if (!f.exists()) throw GradleException("Keystore not found: $f (storeFile in android/key.properties)")
    return f
}

android {
    namespace = "com.knightmarket.app"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_17.toString()
    }

    defaultConfig {
        applicationId = "com.knightmarket.app"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                keyAlias = keyProp("keyAlias")
                keyPassword = keyProp("keyPassword")
                storeFile = keystoreFile()
                storePassword = keyProp("storePassword")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (hasReleaseKey) {
                signingConfigs.getByName("release")
            } else {
                logger.warn("android/key.properties not found: signing release with the DEBUG key. Play Store will reject this build.")
                signingConfigs.getByName("debug")
            }
        }
    }
}

flutter {
    source = "../.."
}
