package dev.taplint.sandbox

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import dev.taplint.sandbox.ui.CheckoutScreen

private val SandboxColorScheme = lightColorScheme(
    primary = Color(0xFF1A4BE0),
    onPrimary = Color.White,
    surface = Color.White,
    onSurface = Color(0xFF111111),
    background = Color(0xFFF6F7F9),
    onBackground = Color(0xFF111111),
)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = SandboxColorScheme) {
                CheckoutScreen(
                    cleanMode = BuildConfig.CLEAN_MODE,
                    onOpenLegacyInsurance = {
                        startActivity(Intent(this, LegacyInsuranceActivity::class.java))
                    },
                )
            }
        }
    }
}
