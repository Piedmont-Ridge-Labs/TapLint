package dev.taplint.sandbox

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val PortalColorScheme = lightColorScheme(
    primary = Color(0xFF1A4BE0),
    onPrimary = Color.White,
    surface = Color.White,
    onSurface = Color(0xFF111111),
    background = Color(0xFFF6F7F9),
    onBackground = Color(0xFF111111),
)

/**
 * Gated login -> authenticated Member Benefits Portal reachable only via deep link `taplint://login`.
 * Demonstrates TapLint's `--pre-crawl` authenticated crawling with env-var credential injection and
 * secret redaction, without affecting unauthenticated `MainActivity` BFS scans.
 */
class MemberLoginActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = PortalColorScheme) {
                MemberAuthFlow(cleanMode = BuildConfig.CLEAN_MODE)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun MemberAuthFlow(cleanMode: Boolean) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var authenticated by remember { mutableStateOf(false) }

    if (!authenticated) {
        Scaffold(
            modifier = Modifier.semantics { testTagsAsResourceId = true },
            topBar = {
                TopAppBar(
                    title = { Text("CivicCare Member Sign In", fontWeight = FontWeight.SemiBold) },
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = Color.White,
                        titleContentColor = Color(0xFF111111),
                    ),
                )
            },
            containerColor = Color(0xFFF6F7F9),
        ) { padding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Text(
                    text = "Sign in to access your private health benefits and digital ID card.",
                    fontSize = 15.sp,
                    color = Color(0xFF333333),
                )

                OutlinedTextField(
                    value = email,
                    onValueChange = {
                        email = it
                        errorMsg = null
                    },
                    label = { Text("Member Email") },
                    singleLine = true,
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("login_email_input"),
                )

                OutlinedTextField(
                    value = password,
                    onValueChange = {
                        password = it
                        errorMsg = null
                    },
                    label = { Text("Password") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("login_password_input"),
                )

                if (errorMsg != null) {
                    Text(
                        text = errorMsg!!,
                        color = Color(0xFFB42318),
                        fontSize = 13.sp,
                        modifier = Modifier.testTag("login_error_text"),
                    )
                }

                Button(
                    onClick = {
                        if (email.trim().equals("demo@taplint.dev", ignoreCase = true) &&
                            password == "SecretPass!2027"
                        ) {
                            authenticated = true
                        } else {
                            errorMsg = "Invalid member email or password."
                        }
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = 48.dp)
                        .testTag("login_submit_btn"),
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1A4BE0)),
                ) {
                    Text("Sign In", fontWeight = FontWeight.SemiBold)
                }
            }
        }
    } else {
        MemberBenefitsPortal(
            memberEmail = email.trim(),
            cleanMode = cleanMode,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun MemberBenefitsPortal(
    memberEmail: String,
    cleanMode: Boolean,
) {
    var priorAuthRequested by remember { mutableStateOf(false) }

    Scaffold(
        modifier = Modifier.semantics { testTagsAsResourceId = true },
        topBar = {
            TopAppBar(
                title = { Text("Member Benefits Portal", fontWeight = FontWeight.SemiBold) },
                actions = {
                    // Post-login WCAG 4.1.2 bug in vulnerable debug mode
                    IconButton(
                        onClick = {},
                        modifier = Modifier.testTag("portal_download_card_btn"),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Download,
                            contentDescription = if (cleanMode) "Download digital member ID card" else null,
                            tint = Color(0xFF111111),
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = Color.White,
                    titleContentColor = Color(0xFF111111),
                ),
            )
        },
        containerColor = Color(0xFFF6F7F9),
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(10.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, Color(0xFFE5E7EB)),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text("Active Coverage · PPO Gold", fontWeight = FontWeight.Bold, fontSize = 17.sp)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("Signed in as", color = Color(0xFF4B5563), fontSize = 14.sp)
                        Text(memberEmail, fontWeight = FontWeight.Medium, fontSize = 14.sp)
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text("Member ID", color = Color(0xFF4B5563), fontSize = 14.sp)
                        Text("CC-9042-8812", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    }

                    // Post-login WCAG 1.4.3 low-contrast bug in vulnerable debug mode
                    Text(
                        text = "Prior authorization decisions are posted within 2 business days.",
                        fontSize = 13.sp,
                        color = if (cleanMode) Color(0xFF525252) else Color(0xFF999999),
                        modifier = Modifier
                            .background(Color.White)
                            .testTag("portal_id_disclaimer"),
                    )
                }
            }

            // Post-login WCAG 1.4.4 fixed-height clipping button at 200% font scale
            if (cleanMode) {
                Button(
                    onClick = { priorAuthRequested = true },
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = 48.dp)
                        .testTag("portal_prior_auth_btn"),
                    contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1A4BE0)),
                ) {
                    Text(
                        text = if (priorAuthRequested) "Authorization Request Queued" else "Request Prior Authorization Form",
                        softWrap = true,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            } else {
                Button(
                    onClick = { priorAuthRequested = true },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(36.dp)
                        .testTag("portal_prior_auth_btn"),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 2.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1A4BE0)),
                ) {
                    Text(
                        text = if (priorAuthRequested) "Authorization Request Queued" else "Request Prior Authorization Form",
                        maxLines = 1,
                        overflow = TextOverflow.Clip,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }

            Spacer(modifier = Modifier.height(12.dp))
        }
    }
}
