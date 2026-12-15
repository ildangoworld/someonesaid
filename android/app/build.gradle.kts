import java.net.URI

plugins {
    id("com.android.application")
}

val defaultServer = providers.gradleProperty("haruServer")
    .orElse(providers.environmentVariable("HARU_ANDROID_SERVER"))
    .orElse("https://someonesaid.ildango.chatgpt.site")
    .get()
    .trim()
val defaultOrigin = if (defaultServer.isEmpty()) "" else {
    val uri = URI(defaultServer)
    require(uri.scheme == "https" && uri.host != null && uri.rawUserInfo == null &&
        uri.rawQuery == null && uri.rawFragment == null && uri.port != 0 && uri.port <= 65535 &&
        uri.rawPath in listOf("", "/")
    ) { "haruServer must be an HTTPS origin, such as https://quotes.example.com" }
    uri.toASCIIString().removeSuffix("/").lowercase()
}

val closedTestPass = providers.gradleProperty("haruClosedTestPass")
    .map { it.toBooleanStrict() }.orElse(false)

android {
    namespace = "app.haru.quote"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "app.haru.quote"
        minSdk = 26
        targetSdk = 36
        versionCode = providers.gradleProperty("haruVersionCode").map { it.toInt() }.getOrElse(1)
        versionName = "1.0"
        buildConfigField("boolean", "CLOSED_TEST_PASS", closedTestPass.get().toString())
        buildConfigField("String", "DEFAULT_SERVER", "\"$defaultOrigin\"")
    }

    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets.getByName("main").assets.srcDirs(
        rootProject.file("../shared"),
        rootProject.file("../web/assets"),
    )
}

dependencies {
    implementation("androidx.activity:activity:1.10.1")
    implementation("androidx.fragment:fragment:1.8.9")
    implementation("com.android.billingclient:billing:8.3.0")
}
