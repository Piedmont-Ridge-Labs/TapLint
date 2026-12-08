package dev.taplint.sandbox

import android.graphics.Color
import android.os.Bundle
import android.widget.Button
import android.widget.ImageButton
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

/**
 * Legacy Android View (XML) screen reachable from Compose CheckoutScreen.
 * Proves TapLint's black-box BFS crawler navigates and audits hybrid Compose + XML apps.
 */
class LegacyInsuranceActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_legacy_insurance)

        val statusView = findViewById<TextView>(R.id.legacy_verify_status)
        if (BuildConfig.CLEAN_MODE) {
            findViewById<TextView>(R.id.legacy_policy_note).setTextColor(Color.parseColor("#595959"))
        }
        findViewById<ImageButton>(R.id.legacy_back_btn).setOnClickListener {
            finish()
        }
        findViewById<Button>(R.id.legacy_verify_btn).setOnClickListener {
            statusView.text = "Plan active · Group #MH-40821"
        }
    }
}
