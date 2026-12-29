package dev.taplint.sandbox.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * TapLint v0 Sandbox Checkout Screen.
 *
 * Intentionally embeds 4 core WCAG 2.1 Level AA violations for deterministic E2E testing:
 *  #1 Touch target 32dp x 32dp (Android 48dp guideline / potential WCAG 2.5.5 AAA; passes 24px WCAG 2.5.8 AA)
 *  #2 Missing contentDescription on top-bar IconButton (WCAG 4.1.2)
 *  #3 Low text contrast #999999 on #FFFFFF (2.85:1 vs 4.5:1 WCAG 1.4.3)
 *  #4 Clipped button label at 200% system font scale (height(40.dp), maxLines=1, WCAG 1.4.4)
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CheckoutScreen(
    cleanMode: Boolean = false,
    onOpenLegacyInsurance: () -> Unit,
) {
    var showFeeDialog by remember { mutableStateOf(false) }
    var paymentStatus by remember { mutableStateOf<String?>(null) }

    Scaffold(
        modifier = Modifier
            .fillMaxSize()
            .semantics { testTagsAsResourceId = true },
        containerColor = Color(0xFFF6F7F9),
        topBar = {
            TopAppBar(expandedHeight = if (cleanMode) 88.dp else TopAppBarDefaults.TopAppBarExpandedHeight,
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = Color.White,
                    titleContentColor = Color(0xFF111111),
                ),
                title = {
                    Column {
                        Text(
                            text = "CivicCare Co-Pay",
                            fontSize = 18.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Text(
                            text = "Municipal Health Portal",
                            fontSize = 12.sp,
                            color = Color(0xFF555555),
                        )
                    }
                },
                actions = {
                    // INTENTIONAL VIOLATION #2 (WCAG 4.1.2) when !cleanMode:
                    // IconButton has contentDescription = null -> TalkBack says "Unlabeled, button"
                    IconButton(
                        onClick = { paymentStatus = "Statement downloaded" },
                        modifier = Modifier.testTag("receipt_download_action"),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Download,
                            contentDescription = if (cleanMode) "Download statement" else null,
                            tint = Color(0xFF111111),
                        )
                    }
                },
            )
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // Upcoming Clinic Visit Card
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(8.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, Color(0xFFE4E6EB)),
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text(
                        text = "Clinic visit",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Color(0xFF1A4BE0),
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "Dr. Hannah Lind · Primary Care",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Color(0xFF111111),
                    )
                    Text(
                        text = "Thu, Dec 10 · 10:30 AM · Room 204",
                        fontSize = 14.sp,
                        color = Color(0xFF444444),
                    )
                }
            }

            // Co-Pay Breakdown Card (contains Violation #1: 32dp x 32dp clickable target)
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(8.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, Color(0xFFE4E6EB)),
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "Co-Pay Breakdown",
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Color(0xFF111111),
                        )

                        // INTENTIONAL VIOLATION #1 (Android 48dp guideline / potential WCAG 2.5.5 AAA) when !cleanMode:
                        // Interactive target constrained to 32dp x 32dp (< 48dp minimum), disabling
                        // Compose's implicit 48dp touch-target padding just like tight/custom controls.
                        val baseViewConfig = LocalViewConfiguration.current
                        val tightViewConfig = remember(baseViewConfig) {
                            object : ViewConfiguration by baseViewConfig {
                                override val minimumTouchTargetSize: DpSize = DpSize.Zero
                            }
                        }
                        CompositionLocalProvider(
                            LocalViewConfiguration provides if (cleanMode) baseViewConfig else tightViewConfig,
                        ) {
                            val infoTargetModifier = if (cleanMode) {
                                Modifier
                                    .testTag("copay_info_tooltip_btn")
                                    .minimumInteractiveComponentSize()
                                    .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                                    .clip(CircleShape)
                                    .background(Color(0xFFF0F2F5))
                                    .clickable(role = Role.Button) { showFeeDialog = true }
                            } else {
                                Modifier
                                    .testTag("copay_info_tooltip_btn")
                                    .size(32.dp)
                                    .clip(CircleShape)
                                    .background(Color(0xFFF0F2F5))
                                    .clickable(role = Role.Button) { showFeeDialog = true }
                            }
                            Box(
                                modifier = infoTargetModifier,
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Info,
                                    contentDescription = "Fee breakdown info",
                                    tint = Color(0xFF444444),
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        }
                    }

                    Spacer(Modifier.height(10.dp))
                    HorizontalDivider(color = Color(0xFFEEEEEE))
                    Spacer(Modifier.height(10.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text("Office visit co-pay", fontSize = 14.sp, color = Color(0xFF444444))
                        Text("$35.00", fontSize = 14.sp, color = Color(0xFF111111))
                    }
                    Spacer(Modifier.height(6.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text("Portal fee", fontSize = 14.sp, color = Color(0xFF444444))
                        Text("$0.00", fontSize = 14.sp, color = Color(0xFF147A4C))
                    }
                    Spacer(Modifier.height(10.dp))
                    HorizontalDivider(color = Color(0xFFEEEEEE))
                    Spacer(Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            "Total due",
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Color(0xFF111111),
                        )
                        Text(
                            "$35.00",
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Color(0xFF111111),
                        )
                    }
                }
            }

            // Secondary navigation into Legacy XML Screen (proves Compose + XML hybrid BFS crawl)
            OutlinedButton(
                onClick = onOpenLegacyInsurance,
                modifier = Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = 48.dp)
                    .testTag("open_legacy_insurance_btn"),
                shape = RoundedCornerShape(6.dp),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            ) {
                Text("View Insurance Card (Legacy XML)")
            }

            // INTENTIONAL VIOLATION #3 (WCAG 1.4.3) when !cleanMode:
            // #999999 text on #FFFFFF background -> 2.85:1 contrast ratio (below 4.5:1 AA minimum)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(6.dp))
                    .background(Color.White)
                    .padding(14.dp),
            ) {
                Text(
                    modifier = Modifier.testTag("copay_refund_policy_text"),
                    text = "Co-pay is refundable up to 24h before your scheduled clinic visit. Receipts sync with your patient record.",
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    color = if (cleanMode) Color(0xFF595959) else Color(0xFF999999),
                )
            }

            // INTENTIONAL VIOLATION #4 (WCAG 1.4.4) when !cleanMode:
            // Fixed height(40.dp) + maxLines = 1 + TextOverflow.Clip clips label at 200% font scale
            Button(
                onClick = { paymentStatus = "Co-pay submitted ($35.00)" },
                modifier = if (cleanMode) {
                    Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = 48.dp)
                        .testTag("primary_confirm_pay_btn")
                } else {
                    Modifier
                        .fillMaxWidth()
                        .height(40.dp)
                        .testTag("primary_confirm_pay_btn")
                },
                shape = RoundedCornerShape(6.dp),
                contentPadding = if (cleanMode) {
                    PaddingValues(horizontal = 20.dp, vertical = 12.dp)
                } else {
                    PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                },
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color(0xFF1A4BE0),
                    contentColor = Color.White,
                ),
            ) {
                Text(
                    text = "Confirm & Pay Co-Pay ($35.00)",
                    fontSize = 15.sp,
                    maxLines = if (cleanMode) Int.MAX_VALUE else 1,
                    softWrap = cleanMode,
                    overflow = if (cleanMode) TextOverflow.Visible else TextOverflow.Clip,
                )
            }

            // Express Receipt & Billing Support Card (simulated PR feature with 3 WCAG 2.1 AA bugs)
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(8.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, Color(0xFFE4E6EB)),
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "Express Receipt & Billing Support",
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Color(0xFF111111),
                        )
                        IconButton(
                            onClick = { paymentStatus = "Billing support: 555-0199" },
                            modifier = Modifier.testTag("express_receipt_help_btn"),
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Info,
                                contentDescription = "Billing support information",
                                tint = Color(0xFF1A1A1A),
                            )
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        modifier = Modifier.testTag("billing_support_notice_text"),
                        text = "Express PDF receipts are emailed right after payment clears.",
                        fontSize = 13.sp,
                        lineHeight = 18.sp,
                        color = Color(0xFF595959),
                    )
                    Spacer(Modifier.height(10.dp))
                    paymentStatus?.let { msg ->
                        Text(
                            text = msg,
                            fontSize = 13.sp,
                            color = Color(0xFF147A4C),
                            style = MaterialTheme.typography.bodySmall,
                        )
                        Spacer(Modifier.height(8.dp))
                    }
                    Button(
                        onClick = { paymentStatus = "Express receipt sent" },
                        modifier = Modifier
                            .fillMaxWidth()
                            .defaultMinSize(minHeight = 48.dp)
                            .testTag("send_express_receipt_btn"),
                        shape = RoundedCornerShape(6.dp),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = Color(0xFF1A4BE0),
                            contentColor = Color.White,
                        ),
                    ) {
                        Text(
                            text = "Send Express Receipt Copy",
                            fontSize = 15.sp,
                            maxLines = Int.MAX_VALUE,
                            softWrap = true,
                            overflow = TextOverflow.Visible,
                        )
                    }
                }
            }
        }
    }

    if (showFeeDialog) {
        AlertDialog(
            onDismissRequest = { showFeeDialog = false },
            title = { Text("Co-Pay Breakdown") },
            text = { Text("Standard municipal clinic primary-care visit co-pay is $35.00 with zero portal fee.") },
            confirmButton = {
                TextButton(onClick = { showFeeDialog = false }) {
                    Text("Close")
                }
            },
        )
    }
}
