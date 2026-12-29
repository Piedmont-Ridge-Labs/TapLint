package dev.taplint.crawler

import android.content.Context
import android.graphics.Bitmap
import android.view.accessibility.AccessibilityNodeInfo
import com.google.android.apps.common.testing.accessibility.framework.AccessibilityCheckPreset
import com.google.android.apps.common.testing.accessibility.framework.AccessibilityCheckResult
import com.google.android.apps.common.testing.accessibility.framework.AccessibilityCheckResultUtils
import com.google.android.apps.common.testing.accessibility.framework.Parameters
import com.google.android.apps.common.testing.accessibility.framework.uielement.AccessibilityHierarchyAndroid
import com.google.android.apps.common.testing.accessibility.framework.utils.contrast.BitmapImage
import java.util.Locale

/**
 * Executes Google Accessibility Test Framework (ATF) checks against a live AccessibilityNodeInfo
 * tree + captured screenshot bitmap, and adds TapLint's Pass 2 (200% font scale) clipping check.
 */
object AtfRunner {

    fun evaluate(
        context: Context,
        rootNode: AccessibilityNodeInfo,
        screenshot: Bitmap?,
        nodes: List<NodeSnapshot>,
        fontScale: Float,
    ): List<RawViolation> {
        val findings = mutableListOf<RawViolation>()
        val seenKeys = mutableSetOf<String>()

        // 1. Run Google Accessibility Test Framework (ATF) preset checks on AccessibilityNodeInfo
        val hierarchy = AccessibilityHierarchyAndroid.newBuilder(rootNode, context).build()
        val params = Parameters().apply {
            if (screenshot != null) {
                putScreenCapture(BitmapImage(screenshot))
            }
        }
        val checks = AccessibilityCheckPreset.getAccessibilityHierarchyChecksForPreset(
            AccessibilityCheckPreset.LATEST,
        )

        val advisoryIgnoredChecks = setOf(
            "TextSizeCheck",
            "RedundantDescriptionCheck",
            "EditableContentDescCheck",
            "ClickableSpanCheck",
        )
        val nonUiGraphicTokens = listOf(
            "background",
            "gradient",
            "backdrop",
            "divider",
            "shadow",
            "scrim",
            "overlay",
            "placeholder",
            "thumbnail",
            "banner",
            "artwork",
            "illustration",
            "logo",
            "brand",
            "mascot",
            "photo",
            "avatar",
            "cover",
            "poster",
            "page_list_item_image",
            "article_image",
            "toggleimage",
            "diagram",
            "preview",
        )
        val occludedMessageFragments = listOf(
            "may be obscured",
            "partially obscured",
            "could not be determined",
            "background color could not be",
        )

        for (check in checks) {
            val checkName = check.javaClass.simpleName
            if (checkName in advisoryIgnoredChecks) continue
            val rawResults = try {
                check.runCheckOnHierarchy(hierarchy, null, params)
            } catch (_: Throwable) {
                emptyList()
            }
            val actionable = AccessibilityCheckResultUtils.getResultsForTypes(
                rawResults,
                setOf(
                    AccessibilityCheckResult.AccessibilityCheckResultType.ERROR,
                    AccessibilityCheckResult.AccessibilityCheckResultType.WARNING,
                ),
            )
            for (res in actionable) {
                val elem = res.element ?: continue
                val rect = elem.boundsInScreen ?: continue
                val bounds = BoundsRect(rect.left, rect.top, rect.right, rect.bottom)
                if (bounds.widthPx == 0 || bounds.heightPx == 0) continue

                val msg = res.getMessage(Locale.US)?.toString().orEmpty()
                val resId = elem.resourceName.orEmpty().substringAfterLast('/')
                val cls = elem.className?.toString().orEmpty()
                val text = elem.text?.toString().orEmpty()
                val desc = elem.contentDescription?.toString().orEmpty()

                // Skip contrast results where ATF itself warns the view is occluded by an overlay/sheet/drawer
                // (prevents red boxes drawn over empty background space behind ViewPagers or modal sheets).
                if (checkName.contains("Contrast", ignoreCase = true) &&
                    occludedMessageFragments.any { msg.contains(it, ignoreCase = true) }
                ) {
                    continue
                }

                // WCAG 1.4.11 applies to active UI components & essential icons — explicitly exempting
                // photographs, brand logos/logotypes, illustrations, and decorative non-interactive ImageViews.
                if (checkName.contains("ImageContrast", ignoreCase = true)) {
                    val lowerId = resId.lowercase()
                    val lowerDesc = desc.trim().lowercase()
                    val simpleCls = cls.substringAfterLast('.')
                    val isNonUiGraphic = nonUiGraphicTokens.any { lowerId.contains(it) } ||
                        lowerDesc.startsWith("image:") ||
                        lowerDesc.startsWith("photo")
                    val isInteractiveControl = elem.isClickable == true ||
                        elem.isCheckable == true ||
                        simpleCls == "ImageButton" ||
                        simpleCls == "CheckBox" ||
                        simpleCls == "Switch" ||
                        simpleCls == "RadioButton" ||
                        simpleCls == "ActionMenuItemView"
                    if (isNonUiGraphic || !isInteractiveControl) {
                        continue
                    }
                }

                // Skip SpeakableTextPresentCheck on empty scroll/list containers (e.g. blank pre-search RecyclerView)
                if (checkName.contains("SpeakableTextPresent", ignoreCase = true)) {
                    val simpleCls = cls.substringAfterLast('.')
                    val isEmptyListContainer = (simpleCls == "RecyclerView" || simpleCls == "ListView" || simpleCls == "ScrollView") &&
                        elem.childViewCount == 0
                    if (isEmptyListContainer) continue
                }

                // Skip ClassNameCheck false positives on standard Material / AndroidX widgets
                // (e.g. com.google.android.material.floatingactionbutton.FloatingActionButton)
                if (checkName.contains("ClassName", ignoreCase = true)) {
                    val isStandardUiLib = cls.startsWith("com.google.android.material.") ||
                        cls.startsWith("androidx.") ||
                        msg.contains("com.google.android.material.") ||
                        msg.contains("androidx.")
                    if (isStandardUiLib) continue
                }

                // WCAG 2.5.8 Inline Exception: skip TouchTargetSizeCheck on inline WebView DOM links/citations
                // (e.g. <a href> spans inside article prose) while keeping native Android/Compose controls.
                if (checkName.contains("TouchTargetSize", ignoreCase = true) && resId.isBlank()) {
                    var ancestor = elem.parentView
                    var insideWebView = false
                    while (ancestor != null) {
                        if (ancestor.className?.toString()?.contains("WebView", ignoreCase = true) == true) {
                            insideWebView = true
                            break
                        }
                        ancestor = ancestor.parentView
                    }
                    if (insideWebView) continue
                }

                // Ignore non-ERROR advisory warnings from unrecognized checks
                val isKnownWcagCheck = checkName.contains("TouchTargetSize", ignoreCase = true) ||
                    checkName.contains("SpeakableText", ignoreCase = true) ||
                    checkName.contains("Contrast", ignoreCase = true) ||
                    checkName.contains("DuplicateSpeakable", ignoreCase = true) ||
                    checkName.contains("ClassName", ignoreCase = true) ||
                    checkName.contains("TraversalOrder", ignoreCase = true)
                if (!isKnownWcagCheck && res.type != AccessibilityCheckResult.AccessibilityCheckResultType.ERROR) {
                    continue
                }

                val mapped = mapCheckToWcag(
                    checkName = checkName,
                    type = res.type,
                    msg = msg,
                    bounds = bounds,
                    density = context.resources.displayMetrics.density,
                )
                val dedupKey = "${mapped.wcagId}|${bounds.left},${bounds.top},${bounds.right},${bounds.bottom}"
                if (seenKeys.add(dedupKey)) {
                    findings.add(
                        RawViolation(
                            checkClass = "Google ATF · $checkName",
                            severity = mapped.severity,
                            wcagId = mapped.wcagId,
                            wcagName = mapped.wcagName,
                            message = msg,
                            measured = mapped.measuredHint.ifBlank { msg.take(80) },
                            required = mapped.requiredHint,
                            className = cls,
                            resourceId = resId,
                            text = text,
                            contentDescription = desc,
                            bounds = bounds,
                        ),
                    )
                }
            }
        }

        // 2. Pass 2 (200% system font scale) explicit ellipsis truncation check (WCAG 1.4.4).
        // Cross-pass fixed-height clipping (1.0x vs 2.0x height delta) is computed by taplint-cli.
        if (fontScale >= 1.8f) {
            for (node in nodes) {
                val simpleCls = node.className.substringAfterLast('.')
                val isTextInput = simpleCls.contains("EditText", ignoreCase = true)
                val isButtonLike = node.isClickable && !isTextInput && node.text.length >= 12
                val explicitlyTruncated = node.text.endsWith("...") || node.text.endsWith("…")
                if (isButtonLike && explicitlyTruncated) {
                    val dedupKey = "WCAG 1.4.4|${node.bounds.left},${node.bounds.top},${node.bounds.right},${node.bounds.bottom}"
                    if (seenKeys.add(dedupKey)) {
                        findings.add(
                            RawViolation(
                                checkClass = "TapLint Pass 2 · FontScale200ClipCheck",
                                severity = "Critical",
                                wcagId = "WCAG 1.4.4",
                                wcagName = "Resize Text",
                                message = "Interactive button label was truncated at 200% font scale: \"${node.text}\".",
                                measured = "Truncated at font_scale ${fontScale}x (${node.heightDp}dp)",
                                required = "Reflowable height >= 48dp without text clipping at 200% font scale",
                                className = node.className,
                                resourceId = node.resourceId,
                                text = node.text,
                                contentDescription = node.contentDescription,
                                bounds = node.bounds,
                            ),
                        )
                    }
                }
            }
        }

        return findings
    }

    private data class WcagMapping(
        val wcagId: String,
        val wcagName: String,
        val severity: String,
        val measuredHint: String,
        val requiredHint: String,
    )

    private fun classifyTouchTarget(wDp: Int, hDp: Int): WcagMapping {
        val hasDims = wDp > 0 && hDp > 0
        val sizeHint = if (hasDims) "${wDp}dp x ${hDp}dp" else "Below 48dp target"
        val minDim = if (hasDims) minOf(wDp, hDp) else -1
        return when {
            hasDims && minDim < 24 -> WcagMapping(
                wcagId = "Android 48dp / WCAG 2.5.8",
                wcagName = "Touch Target Size (Android; potential WCAG 2.5.8 AA / 2.5.5 AAA)",
                severity = "Serious",
                measuredHint = sizeHint,
                requiredHint = "48dp x 48dp (Android); 24px AA / 44px AAA (WCAG, exceptions apply)",
            )
            hasDims && minDim < 44 -> WcagMapping(
                wcagId = "Android 48dp / WCAG 2.5.5",
                wcagName = "Touch Target Size (Android; potential WCAG 2.5.5 AAA)",
                severity = "Serious",
                measuredHint = sizeHint,
                requiredHint = "48dp x 48dp (Android); 44px AAA (WCAG 2.5.5, exceptions apply)",
            )
            else -> WcagMapping(
                wcagId = "Android 48dp",
                wcagName = "Touch Target Size (Android Guideline)",
                severity = "Moderate",
                measuredHint = sizeHint,
                requiredHint = "48dp x 48dp (Android recommendation)",
            )
        }
    }

    private fun mapCheckToWcag(
        checkName: String,
        type: AccessibilityCheckResult.AccessibilityCheckResultType,
        msg: String,
        bounds: BoundsRect,
        density: Float,
    ): WcagMapping {
        val defaultSeverity = if (type == AccessibilityCheckResult.AccessibilityCheckResultType.ERROR) {
            "Critical"
        } else {
            "Serious"
        }
        return when {
            checkName.contains("TouchTargetSize", ignoreCase = true) -> {
                val wDp = kotlin.math.round(bounds.widthPx / density).toInt()
                val hDp = kotlin.math.round(bounds.heightPx / density).toInt()
                classifyTouchTarget(wDp, hDp)
            }
            checkName.contains("ClassName", ignoreCase = true) -> WcagMapping(
                wcagId = "WCAG 4.1.2",
                wcagName = "Name, Role, Value",
                severity = "Serious",
                measuredHint = Regex("""type (\S+)""").find(msg)?.groupValues?.get(1)?.let { "Obfuscated class $it" }
                    ?: "Unresolvable accessibility className",
                requiredHint = "Standard Android/Compose role or un-obfuscated accessibility className",
            )
            checkName.contains("DuplicateSpeakable", ignoreCase = true) -> {
                val dupLabel = Regex("""speakable text:\s*"([^"]+)"""", RegexOption.IGNORE_CASE)
                    .find(msg)?.groupValues?.get(1)?.trim()
                WcagMapping(
                    wcagId = "WCAG 2.4.6",
                    wcagName = "Headings and Labels",
                    severity = "Serious",
                    measuredHint = if (!dupLabel.isNullOrBlank()) {
                        """Duplicate clickable label: "$dupLabel""""
                    } else {
                        "Duplicate clickable label"
                    },
                    requiredHint = "Unique descriptive label per action",
                )
            }
            checkName.contains("SpeakableText", ignoreCase = true) -> WcagMapping(
                wcagId = "WCAG 4.1.2",
                wcagName = "Name, Role, Value",
                severity = "Critical",
                measuredHint = "contentDescription = null",
                requiredHint = "Non-empty speakable label",
            )
            checkName.contains("ImageContrast", ignoreCase = true) -> {
                val ratio = Regex("""ratio is (\d+\.\d+)""").find(msg)?.groupValues?.get(1)
                    ?: Regex("""(\d+\.\d+):1""").find(msg)?.groupValues?.get(1)
                val colors = Regex("""#[0-9A-Fa-f]{6}""").findAll(msg).map { it.value.uppercase() }.toList()
                val hint = when {
                    ratio != null && colors.size >= 2 -> "$ratio:1 (${colors[0]} on ${colors[1]})"
                    ratio != null -> "$ratio:1"
                    else -> "Icon contrast below 3.0:1"
                }
                WcagMapping(
                    wcagId = "WCAG 1.4.11",
                    wcagName = "Non-text Contrast",
                    severity = "Serious",
                    measuredHint = hint,
                    requiredHint = "3.0:1 minimum for UI components & icons",
                )
            }
            checkName.contains("Contrast", ignoreCase = true) -> {
                val ratio = Regex("""ratio is (\d+\.\d+)""").find(msg)?.groupValues?.get(1)
                    ?: Regex("""(\d+\.\d+):1""").find(msg)?.groupValues?.get(1)
                val colors = Regex("""#[0-9A-Fa-f]{6}""").findAll(msg).map { it.value.uppercase() }.toList()
                val hint = when {
                    ratio != null && colors.size >= 2 -> "$ratio:1 (${colors[0]} on ${colors[1]})"
                    ratio != null -> "$ratio:1"
                    else -> "Contrast below threshold"
                }
                WcagMapping(
                    wcagId = "WCAG 1.4.3",
                    wcagName = "Contrast (Minimum)",
                    severity = "Serious",
                    measuredHint = hint,
                    requiredHint = "4.5:1 minimum for normal text",
                )
            }
            checkName.contains("TraversalOrder", ignoreCase = true) -> WcagMapping(
                wcagId = "WCAG 2.4.3",
                wcagName = "Focus Order",
                severity = "Serious",
                measuredHint = "Cyclic or broken TalkBack traversal order",
                requiredHint = "Acyclic logical focus traversal order",
            )
            else -> WcagMapping(
                wcagId = "WCAG 4.1.2",
                wcagName = "Name, Role, Value",
                severity = defaultSeverity,
                measuredHint = msg.take(72),
                requiredHint = "WCAG 2.1 Level AA compliance",
            )
        }
    }
}
