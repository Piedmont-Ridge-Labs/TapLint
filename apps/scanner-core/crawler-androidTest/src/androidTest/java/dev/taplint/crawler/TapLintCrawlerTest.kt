package dev.taplint.crawler

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.uiAutomator
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.FileOutputStream

/**
 * External Black-Box TapLint Crawler using UIAutomator 2.4.1 (`uiAutomator` DSL scope)
 * and Google Accessibility Test Framework (ATF) targeting Android 14/15 (API 34/35).
 *
 * Instrumentation arguments:
 *  -e targetPackage dev.taplint.sandbox
 *  -e passName pass1|pass2
 *  -e fontScale 1.0|2.0
 *  -e maxTaps 20
 *  -e recordStartEpochMs 1764000000000
 *  -e preCrawlFile /sdcard/Android/data/dev.taplint.crawler/files/taplint/precrawl.json
 */
@RunWith(AndroidJUnit4::class)
@SdkSuppress(minSdkVersion = 34)
class TapLintCrawlerTest {

    private data class TapTarget(
        val label: String,
        val centerX: Int,
        val centerY: Int,
        val fromScreenHash: String,
    )

    @Test
    fun crawlAndAuditTargetApk() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val args = InstrumentationRegistry.getArguments()
        val targetPackage = args.getString("targetPackage") ?: "dev.taplint.sandbox"
        val passName = args.getString("passName") ?: "pass1"
        val fontScale = args.getString("fontScale")?.toFloatOrNull()
            ?: instrumentation.targetContext.resources.configuration.fontScale
        val maxTaps = args.getString("maxTaps")?.toIntOrNull() ?: 20
        val recordStartEpochMs = args.getString("recordStartEpochMs")?.toLongOrNull()
        val preCrawlFilePath = args.getString("preCrawlFile")
        val checkOrientation = args.getString("checkOrientation")?.equals("true", ignoreCase = true) == true

        val preCrawlJson: JSONObject? = preCrawlFilePath?.let { p ->
            val f = File(p)
            if (f.exists() && f.canRead()) {
                try {
                    JSONObject(f.readText(Charsets.UTF_8))
                } catch (t: Throwable) {
                    Log.w(TAG, "[$passName] Failed parsing preCrawlFile $p: ${t.message}")
                    null
                }
            } else {
                Log.w(TAG, "[$passName] preCrawlFile not found or unreadable: $p")
                null
            }
        }

        val outputDir = File(
            instrumentation.targetContext.getExternalFilesDir("taplint"),
            passName,
        ).apply {
            if (exists()) deleteRecursively()
            mkdirs()
        }

        val startTime = SystemClock.elapsedRealtime()
        val visitedHashes = linkedSetOf<String>()
        val tappedKeys = mutableSetOf<String>()
        val bfsQueue = ArrayDeque<TapTarget>()
        val auditedScreens = mutableListOf<ScreenAuditRecord>()
        val tapEvents = mutableListOf<TapEventRecord>()
        var tapsExecuted = 0

        fun nowRelMs(): Long =
            if (recordStartEpochMs != null && recordStartEpochMs > 0L) {
                (System.currentTimeMillis() - recordStartEpochMs).coerceAtLeast(0L)
            } else {
                SystemClock.elapsedRealtime() - startTime
            }

        fun recordAction(
            kind: String,
            x: Int,
            y: Int,
            label: String,
            x2: Int? = null,
            y2: Int? = null,
        ) {
            tapEvents.add(
                TapEventRecord(
                    index = tapEvents.size + 1,
                    kind = kind,
                    tMs = nowRelMs(),
                    x = x,
                    y = y,
                    x2 = x2,
                    y2 = y2,
                    label = label.take(36),
                ),
            )
        }

        uiAutomator {
            fun findClickableDialogButton(
                node: AccessibilityNodeInfo,
                preferredIds: Set<String>,
                preferredTexts: Set<String>,
            ): Rect? {
                if (node.isVisibleToUser && node.isClickable && node.isEnabled) {
                    val resId = node.viewIdResourceName.orEmpty().substringAfterLast('/')
                    val label = node.text?.toString()?.trim()?.lowercase().orEmpty()
                    if (resId in preferredIds || label in preferredTexts) {
                        val r = Rect()
                        node.getBoundsInScreen(r)
                        if (r.width() > 0 && r.height() > 0) return r
                    }
                }
                for (i in 0 until node.childCount) {
                    val child = node.getChild(i) ?: continue
                    val hit = findClickableDialogButton(child, preferredIds, preferredTexts)
                    if (hit != null) return hit
                }
                return null
            }

            fun dismissSystemDialogsIfPresent(): Boolean {
                var dismissedAny = false
                repeat(3) {
                    val root = uiAutomation.rootInActiveWindow ?: return dismissedAny
                    val pkg = root.packageName?.toString().orEmpty()
                    val isPermissionUi = pkg.contains("permissioncontroller", ignoreCase = true) ||
                        pkg.contains("packageinstaller", ignoreCase = true)
                    val isSystemAlert = pkg == "android"
                    if (!isPermissionUi && !isSystemAlert) return dismissedAny

                    val targetRect = if (isPermissionUi) {
                        findClickableDialogButton(
                            root,
                            preferredIds = setOf(
                                "permission_allow_foreground_only_button",
                                "permission_allow_button",
                                "permission_allow_one_time_button",
                                "permission_allow_all_button",
                            ),
                            preferredTexts = setOf(
                                "while using the app",
                                "allow",
                                "only this time",
                                "allow all",
                            ),
                        )
                    } else {
                        findClickableDialogButton(
                            root,
                            preferredIds = setOf("button1", "aerr_close", "aerr_wait"),
                            preferredTexts = setOf("ok", "wait", "continue", "close app"),
                        )
                    }

                    if (targetRect != null) {
                        Log.i(TAG, "[$passName] Auto-dismissing system dialog ($pkg) at (${targetRect.centerX()}, ${targetRect.centerY()})")
                        recordAction("dialog", targetRect.centerX(), targetRect.centerY(), "Allow dialog")
                        device.click(targetRect.centerX(), targetRect.centerY())
                        device.waitForIdle(1_200L)
                        dismissedAny = true
                    } else {
                        return dismissedAny
                    }
                }
                return dismissedAny
            }

            fun canScrollDown(node: AccessibilityNodeInfo): Boolean {
                if (!node.isVisibleToUser) return false
                val hasScrollForward = node.actionList.any {
                    it.id == AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD.id
                }
                if (node.isScrollable && hasScrollForward) return true
                for (i in 0 until node.childCount) {
                    val child = node.getChild(i) ?: continue
                    if (canScrollDown(child)) return true
                }
                return false
            }

            fun waitForTargetWindowReady(timeoutMs: Long = 12_000L): Boolean {
                val deadline = SystemClock.elapsedRealtime() + timeoutMs
                while (SystemClock.elapsedRealtime() < deadline) {
                    dismissSystemDialogsIfPresent()
                    val root = uiAutomation.rootInActiveWindow
                    if (root != null && root.packageName?.toString() == targetPackage && root.childCount > 0) {
                        return true
                    }
                    SystemClock.sleep(400L)
                }
                return false
            }

            fun launchTarget() {
                startApp(packageName = targetPackage)
                try {
                    waitForAppToBeVisible(appPackageName = targetPackage, timeoutMs = 8_000L)
                } catch (_: Throwable) {
                    // Cold-start heavy APKs or immediate permission dialogs handled by waitForTargetWindowReady
                }
                waitForTargetWindowReady(12_000L)
                device.waitForIdle(1_500L)
            }

            fun openDeepLink(uri: String) {
                val dm = instrumentation.targetContext.resources.displayMetrics
                val safeUri = uri.trim()
                Log.i(TAG, "[$passName] Opening deep link: $safeUri")
                recordAction("deeplink", dm.widthPixels / 2, 120, safeUri)
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(safeUri)).apply {
                    setPackage(targetPackage)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                }
                instrumentation.targetContext.startActivity(intent)
                waitForTargetWindowReady(8_000L)
                device.waitForIdle(1_500L)
            }

            fun findNodeByPredicate(
                root: AccessibilityNodeInfo,
                predicate: (AccessibilityNodeInfo) -> Boolean,
            ): AccessibilityNodeInfo? {
                if (root.isVisibleToUser && predicate(root)) return root
                for (i in 0 until root.childCount) {
                    val child = root.getChild(i) ?: continue
                    val hit = findNodeByPredicate(child, predicate)
                    if (hit != null) return hit
                }
                return null
            }

            fun findNodeById(root: AccessibilityNodeInfo, resourceId: String): AccessibilityNodeInfo? {
                val wanted = resourceId.trim().substringAfterLast('/')
                return findNodeByPredicate(root) { n ->
                    val id = n.viewIdResourceName.orEmpty().substringAfterLast('/')
                    id.equals(wanted, ignoreCase = true)
                }
            }

            fun findNodeByText(root: AccessibilityNodeInfo, text: String, preferEditable: Boolean = false): AccessibilityNodeInfo? {
                val wanted = text.trim()
                val matchFn: (AccessibilityNodeInfo, Boolean) -> Boolean = { n, exact ->
                    val t = n.text?.toString()?.trim().orEmpty()
                    val d = n.contentDescription?.toString()?.trim().orEmpty()
                    val h = n.hintText?.toString()?.trim().orEmpty()
                    if (exact) {
                        t.equals(wanted, ignoreCase = true) ||
                            d.equals(wanted, ignoreCase = true) ||
                            h.equals(wanted, ignoreCase = true)
                    } else {
                        t.contains(wanted, ignoreCase = true) ||
                            d.contains(wanted, ignoreCase = true) ||
                            h.contains(wanted, ignoreCase = true)
                    }
                }
                if (preferEditable) {
                    findNodeByPredicate(root) { it.isEditable && matchFn(it, true) }?.let { return it }
                    findNodeByPredicate(root) { it.isEditable && matchFn(it, false) }?.let { return it }
                }
                findNodeByPredicate(root) { matchFn(it, true) }?.let { return it }
                return findNodeByPredicate(root) { matchFn(it, false) }
            }

            fun waitForNode(timeoutMs: Long = 5_000L, finder: (AccessibilityNodeInfo) -> AccessibilityNodeInfo?): AccessibilityNodeInfo? {
                val deadline = SystemClock.elapsedRealtime() + timeoutMs
                while (SystemClock.elapsedRealtime() < deadline) {
                    dismissSystemDialogsIfPresent()
                    val root = uiAutomation.rootInActiveWindow
                    if (root != null) {
                        val hit = finder(root)
                        if (hit != null) return hit
                    }
                    SystemClock.sleep(300L)
                }
                return null
            }

            fun executePreCrawlSteps(recipe: JSONObject) {
                val steps = recipe.optJSONArray("steps") ?: return
                if (steps.length() == 0) return
                Log.i(TAG, "[$passName] Running pre-crawl flow '${recipe.optString("name")}' (${steps.length()} steps)")

                for (i in 0 until steps.length()) {
                    val step = steps.optJSONObject(i) ?: continue
                    val action = step.optString("action")
                    val optional = step.optBoolean("optional", false)
                    try {
                        when (action) {
                            "deepLink" -> {
                                val uri = step.optString("uri")
                                if (uri.isNotBlank()) openDeepLink(uri)
                            }
                            "tapId" -> {
                                val resId = step.optString("resourceId")
                                val node = waitForNode(5_000L) { findNodeById(it, resId) }
                                if (node != null) {
                                    val r = Rect()
                                    node.getBoundsInScreen(r)
                                    recordAction("precrawl", r.centerX(), r.centerY(), "Tap $resId")
                                    device.click(r.centerX(), r.centerY())
                                    device.waitForIdle(1_500L)
                                } else if (!optional) {
                                    throw IllegalStateException("Pre-crawl tapId not found: $resId")
                                }
                            }
                            "tapText" -> {
                                val text = step.optString("text")
                                val node = waitForNode(5_000L) { findNodeByText(it, text) }
                                if (node != null) {
                                    val r = Rect()
                                    node.getBoundsInScreen(r)
                                    recordAction("precrawl", r.centerX(), r.centerY(), "Tap $text")
                                    device.click(r.centerX(), r.centerY())
                                    device.waitForIdle(1_500L)
                                } else if (!optional) {
                                    throw IllegalStateException("Pre-crawl tapText not found: $text")
                                }
                            }
                            "typeText" -> {
                                val targetId = step.optString("targetId")
                                val targetText = step.optString("targetText")
                                val value = step.optString("value")
                                val isSecret = step.optBoolean("secret", false)

                                val node = waitForNode(5_000L) { root ->
                                    if (targetId.isNotBlank()) {
                                        findNodeById(root, targetId)
                                    } else {
                                        findNodeByText(root, targetText, preferEditable = true)
                                    }
                                }
                                if (node != null) {
                                    val r = Rect()
                                    node.getBoundsInScreen(r)
                                    val safeLabel = if (isSecret) {
                                        "Enter [REDACTED]"
                                    } else {
                                        "Type ${targetId.ifBlank { targetText }}"
                                    }
                                    // Never log `value` anywhere when typing credentials
                                    Log.i(TAG, "[$passName] Pre-crawl $safeLabel at (${r.centerX()}, ${r.centerY()})")
                                    recordAction("precrawl", r.centerX(), r.centerY(), safeLabel)
                                    device.click(r.centerX(), r.centerY())
                                    SystemClock.sleep(350L)

                                    val setArgs = Bundle().apply {
                                        putCharSequence(
                                            AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                                            value,
                                        )
                                    }
                                    val refreshed = waitForNode(1_500L) { root ->
                                        if (targetId.isNotBlank()) findNodeById(root, targetId)
                                        else findNodeByText(root, targetText, preferEditable = true)
                                    } ?: node
                                    val editableTarget = if (refreshed.isEditable) {
                                        refreshed
                                    } else {
                                        findNodeByPredicate(refreshed) { it.isEditable } ?: refreshed
                                    }
                                    val applied = editableTarget.performAction(
                                        AccessibilityNodeInfo.ACTION_SET_TEXT,
                                        setArgs,
                                    )
                                    if (!applied) {
                                        val escaped = value.replace(" ", "%s").replace("\"", "\\\"")
                                        device.executeShellCommand("input text \"$escaped\"")
                                    }
                                    device.waitForIdle(800L)
                                } else if (!optional) {
                                    val dbgRoot = uiAutomation.rootInActiveWindow
                                    val dbgPkg = dbgRoot?.packageName?.toString() ?: "null"
                                    val dbgIds = dbgRoot?.let { r ->
                                        ScreenHasher.collectNodes(r, instrumentation.targetContext.resources.displayMetrics.density)
                                            .mapNotNull { n -> n.resourceId.ifBlank { n.text.take(20) }.ifBlank { null } }
                                            .take(12)
                                            .joinToString(", ")
                                    } ?: "none"
                                    throw IllegalStateException(
                                        "Pre-crawl typeText target not found: ${targetId.ifBlank { targetText }} (activePkg=$dbgPkg, visible=[$dbgIds])",
                                    )
                                }
                            }
                            "waitForText" -> {
                                val text = step.optString("text")
                                val timeoutMs = step.optLong("timeoutMs", 6_000L)
                                val found = waitForNode(timeoutMs) { findNodeByText(it, text) }
                                if (found == null && !optional) {
                                    throw IllegalStateException("Pre-crawl waitForText timed out: $text")
                                }
                            }
                            "pressBack" -> {
                                recordAction("back", 0, 0, "Recipe back")
                                device.pressBack()
                                device.waitForIdle(1_000L)
                            }
                            "sleep" -> {
                                val ms = step.optLong("ms", 500L).coerceIn(50L, 10_000L)
                                SystemClock.sleep(ms)
                            }
                        }
                    } catch (t: Throwable) {
                        if (optional) {
                            Log.w(TAG, "[$passName] Optional pre-crawl step #$i ($action) skipped: ${t.message}")
                        } else {
                            throw t
                        }
                    }
                }
                dismissSystemDialogsIfPresent()
                device.waitForIdle(1_500L)
            }

            fun enqueueScreenTargets(baseHash: String, nodes: List<NodeSnapshot>, widthPx: Int, heightPx: Int) {
                val safeTop = (heightPx * 0.045).toInt()
                val safeBottom = (heightPx * 0.975).toInt()
                val clickableEnabled = nodes.filter { it.isClickable && it.isEnabled }
                val hasCompactControls = clickableEnabled.any { n ->
                    n.bounds.widthPx < widthPx * 0.94 || n.bounds.heightPx < heightPx * 0.68
                }
                for (node in clickableEnabled) {
                    // Avoid wasting BFS taps on full-screen backdrop containers when real buttons exist
                    if (hasCompactControls &&
                        node.bounds.widthPx >= widthPx * 0.94 &&
                        node.bounds.heightPx >= heightPx * 0.68
                    ) {
                        continue
                    }
                    val cx = (node.bounds.left + node.bounds.right) / 2
                    val cy = (node.bounds.top + node.bounds.bottom) / 2
                    if (cx <= 0 || cx >= widthPx || cy <= safeTop || cy >= safeBottom) continue
                    val targetKey = "$baseHash|${node.nodeKey}"
                    if (tappedKeys.add(targetKey)) {
                        bfsQueue.addLast(
                            TapTarget(
                                label = node.resourceId.ifBlank {
                                    node.text.ifBlank { node.contentDescription.ifBlank { node.className } }
                                },
                                centerX = cx,
                                centerY = cy,
                                fromScreenHash = baseHash,
                            ),
                        )
                    }
                }
            }

            // Launch target black-box APK cleanly inside UIAutomator 2.4.1 test scope
            launchTarget()

            val hasPreCrawlSteps = (preCrawlJson?.optJSONArray("steps")?.length() ?: 0) > 0
            if (hasPreCrawlSteps && preCrawlJson != null) {
                executePreCrawlSteps(preCrawlJson)
            }

            fun computeBoundsFingerprint(root: AccessibilityNodeInfo): Long {
                var hash = 1125899906842597L
                val r = Rect()
                fun walk(node: AccessibilityNodeInfo, depth: Int) {
                    if (!node.isVisibleToUser || depth > 14) return
                    node.getBoundsInScreen(r)
                    hash = hash * 31L + r.left
                    hash = hash * 31L + r.top
                    hash = hash * 31L + r.right
                    hash = hash * 31L + r.bottom
                    for (i in 0 until node.childCount) {
                        val child = node.getChild(i) ?: continue
                        walk(child, depth + 1)
                    }
                }
                walk(root, 0)
                return hash
            }

            fun freshActiveRoot(): AccessibilityNodeInfo? {
                try {
                    uiAutomation.clearCache()
                } catch (_: Throwable) {
                    // best-effort cache flush (API 33+)
                }
                return uiAutomation.rootInActiveWindow
            }

            fun waitForStableRoot(): Pair<AccessibilityNodeInfo, Long>? {
                var prevRoot = freshActiveRoot() ?: return null
                if (prevRoot.packageName?.toString() != targetPackage) return prevRoot to 0L
                var prevFp = computeBoundsFingerprint(prevRoot)
                // Wait up to ~1.2s until two consecutive uncached hierarchy reads share identical bounds
                // (prevents BottomSheetDialog animations or 2nd-pass TextView wraps shifting red boxes).
                repeat(4) {
                    SystemClock.sleep(300L)
                    val currRoot = freshActiveRoot() ?: return prevRoot to prevFp
                    if (currRoot.packageName?.toString() != targetPackage) return currRoot to 0L
                    val currFp = computeBoundsFingerprint(currRoot)
                    if (currFp == prevFp) {
                        return currRoot to currFp
                    }
                    prevRoot = currRoot
                    prevFp = currFp
                }
                return prevRoot to prevFp
            }

            fun captureCurrentScreen(
                triggerAction: String,
                allowScrollPass: Boolean = true,
                enqueueTargets: Boolean = true,
                hashSalt: String = "",
            ): String? {
                dismissSystemDialogsIfPresent()
                val stablePair = waitForStableRoot() ?: return null
                var root = stablePair.first
                var stableFp = stablePair.second
                val activePkg = root.packageName?.toString().orEmpty()
                if (activePkg != targetPackage) {
                    Log.i(TAG, "Left target package ($activePkg); skipping audit")
                    return null
                }

                val baseHash = ScreenHasher.compute(root)
                val screenHash = if (hashSalt.isEmpty()) baseHash else "${baseHash.take(12)}-$hashSalt"
                if (!visitedHashes.add(screenHash)) {
                    return screenHash
                }

                val screenIndex = auditedScreens.size + 1
                val screenshotName = "screen-${screenIndex.toString().padStart(2, '0')}-$screenHash.png"
                val screenshotFile = File(outputDir, screenshotName)
                var bitmap: Bitmap? = uiAutomation.takeScreenshot()
                // Verify layout did not shift mid-screenshot; re-sync once if bounds changed
                val postRoot = freshActiveRoot()
                if (postRoot != null && postRoot.packageName?.toString() == targetPackage) {
                    val postFp = computeBoundsFingerprint(postRoot)
                    if (postFp != stableFp) {
                        Log.i(TAG, "[$passName] Layout shifted mid-capture on $screenHash; re-syncing frame")
                        bitmap?.recycle()
                        SystemClock.sleep(350L)
                        val resync = waitForStableRoot()
                        if (resync != null && resync.first.packageName?.toString() == targetPackage) {
                            root = resync.first
                            stableFp = resync.second
                        } else {
                            root = postRoot
                        }
                        bitmap = uiAutomation.takeScreenshot()
                    } else {
                        root = postRoot
                    }
                }
                if (bitmap != null) {
                    FileOutputStream(screenshotFile).use { fos ->
                        bitmap.compress(Bitmap.CompressFormat.PNG, 100, fos)
                    }
                } else {
                    device.takeScreenshot(screenshotFile)
                }

                val dm = instrumentation.targetContext.resources.displayMetrics
                val nodes = ScreenHasher.collectNodes(root, dm.density)
                val violations = AtfRunner.evaluate(
                    context = instrumentation.targetContext,
                    rootNode = root,
                    screenshot = bitmap,
                    nodes = nodes,
                    fontScale = fontScale,
                )
                bitmap?.recycle()

                val titleHint = nodes.firstOrNull { it.text.isNotBlank() }?.text
                    ?: "Screen $screenIndex"

                auditedScreens.add(
                    ScreenAuditRecord(
                        screenIndex = screenIndex,
                        screenHash = screenHash,
                        activityHint = titleHint,
                        screenshotFile = screenshotName,
                        screenWidthPx = dm.widthPixels,
                        screenHeightPx = dm.heightPixels,
                        density = dm.density,
                        fontScale = fontScale,
                        triggerAction = triggerAction,
                        violations = violations,
                        nodes = nodes,
                    ),
                )

                if (enqueueTargets) {
                    enqueueScreenTargets(baseHash, nodes, dm.widthPixels, dm.heightPixels)
                }

                // 1-scroll below-the-fold pass: catches buttons & text pushed off-screen (especially at 200% font scale)
                val scrollable = allowScrollPass && canScrollDown(root)
                val hasBottomEdgeNode = allowScrollPass && nodes.any {
                    it.bounds.bottom >= dm.heightPixels - 40 && it.bounds.top < dm.heightPixels - 10
                }
                if (scrollable || hasBottomEdgeNode) {
                    val w = dm.widthPixels
                    val h = dm.heightPixels
                    val sy1 = (h * 0.78).toInt()
                    val sy2 = (h * 0.22).toInt()
                    recordAction("swipe", w / 2, sy1, "Scroll down", w / 2, sy2)
                    device.swipe(w / 2, sy1, w / 2, sy2, 18)
                    device.waitForIdle(1_500L)
                    SystemClock.sleep(300L)

                    val afterRoot = freshActiveRoot()
                    val afterPkg = afterRoot?.packageName?.toString().orEmpty()
                    if (afterRoot != null && afterPkg == targetPackage) {
                        val afterNodes = ScreenHasher.collectNodes(afterRoot, dm.density)
                        val afterHash = ScreenHasher.compute(afterRoot)
                        val movedSignificantly = afterHash != baseHash ||
                            afterNodes.any { a ->
                                val prev = nodes.firstOrNull { it.nodeKey == a.nodeKey }
                                prev != null && kotlin.math.abs(prev.bounds.top - a.bounds.top) > 120
                            }
                        if (movedSignificantly) {
                            captureCurrentScreen(
                                triggerAction = "$triggerAction:scroll",
                                allowScrollPass = false,
                                enqueueTargets = false,
                                hashSalt = "sc",
                            )
                        }
                        // Scroll back to top so queued top-viewport BFS tap coordinates stay accurate
                        val ry1 = (h * 0.24).toInt()
                        val ry2 = (h * 0.84).toInt()
                        recordAction("swipe", w / 2, ry1, "Scroll back up", w / 2, ry2)
                        device.swipe(w / 2, ry1, w / 2, ry2, 18)
                        device.waitForIdle(1_200L)
                    }
                }

                return baseHash
            }

            fun findOnboardingAdvanceButton(root: AccessibilityNodeInfo): Pair<String, Rect>? {
                val dm = instrumentation.targetContext.resources.displayMetrics
                val nodes = ScreenHasher.collectNodes(root, dm.density)
                val clickable = nodes.filter { it.isClickable && it.isEnabled }
                // Onboarding screens typically have very few clickable controls (<= 5) + a clear CTA
                if (clickable.isEmpty() || clickable.size > 5) return null

                val priorityLabels = listOf(
                    "skip",
                    "get started",
                    "continue",
                    "next",
                    "forward",
                    "done",
                    "accept",
                    "agree",
                    "primarycta",
                    "start",
                )
                for (wanted in priorityLabels) {
                    val match = clickable.firstOrNull { n ->
                        val t = n.text.trim().lowercase()
                        val d = n.contentDescription.trim().lowercase()
                        val id = n.resourceId.trim().lowercase()
                        t == wanted ||
                            d == wanted ||
                            id.contains(wanted) ||
                            (wanted.length >= 6 && (t.contains(wanted) || d.contains(wanted)))
                    }
                    if (match != null) {
                        val r = Rect(match.bounds.left, match.bounds.top, match.bounds.right, match.bounds.bottom)
                        return (match.text.ifBlank { wanted }) to r
                    }
                }
                return null
            }

            // Advance through multi-step onboarding / intro carousels unless a pre-crawl recipe already navigated us
            if (!hasPreCrawlSteps) {
                for (step in 0 until 5) {
                    val beforeHash = captureCurrentScreen(
                        triggerAction = if (step == 0) "launch" else "onboarding:$step",
                        enqueueTargets = false,
                    )
                    val root = uiAutomation.rootInActiveWindow ?: break
                    if (root.packageName?.toString() != targetPackage) break
                    val advance = findOnboardingAdvanceButton(root) ?: break
                    val (label, rect) = advance
                    Log.i(TAG, "[$passName] Onboarding advance ($step) -> '$label' at (${rect.centerX()}, ${rect.centerY()})")
                    recordAction("onboarding", rect.centerX(), rect.centerY(), label)
                    device.click(rect.centerX(), rect.centerY())
                    device.waitForIdle(2_000L)
                    dismissSystemDialogsIfPresent()
                    val afterRoot = uiAutomation.rootInActiveWindow
                    val afterHash = afterRoot?.let { ScreenHasher.compute(it) }
                    if (beforeHash != null && afterHash == beforeHash) {
                        Log.i(TAG, "[$passName] Onboarding click '$label' made no screen change; ending intro advance.")
                        break
                    }
                }
            }

            fun auditOrientationSupport() {
                if (!checkOrientation || fontScale >= 1.5f) return
                val dm = instrumentation.targetContext.resources.displayMetrics
                if (dm.heightPixels <= dm.widthPixels) return
                Log.i(TAG, "[$passName] Testing WCAG 1.3.4 orientation reflow (rotating to landscape)...")
                recordAction("rotate", dm.widthPixels / 2, dm.heightPixels / 2, "Landscape check")
                try {
                    device.setOrientationLeft()
                    SystemClock.sleep(1_500L)
                    device.waitForIdle(1_500L)

                    val stable = waitForStableRoot()
                    val landRoot = stable?.first
                    if (landRoot != null && landRoot.packageName?.toString() == targetPackage) {
                        val rootRect = Rect()
                        landRoot.getBoundsInScreen(rootRect)
                        if (rootRect.height() > rootRect.width()) {
                            // Activity stayed locked to portrait after landscape rotation request
                            val landDm = instrumentation.targetContext.resources.displayMetrics
                            val shotIdx = auditedScreens.size + 1
                            val landHash = "${ScreenHasher.compute(landRoot).take(12)}-lock"
                            val shotName = "screen-${shotIdx.toString().padStart(2, '0')}-$landHash.png"
                            val shotFile = File(outputDir, shotName)
                            val bmp = uiAutomation.takeScreenshot()
                            if (bmp != null) {
                                FileOutputStream(shotFile).use { fos ->
                                    bmp.compress(Bitmap.CompressFormat.PNG, 100, fos)
                                }
                                bmp.recycle()
                            } else {
                                device.takeScreenshot(shotFile)
                            }
                            auditedScreens.add(
                                ScreenAuditRecord(
                                    screenIndex = shotIdx,
                                    screenHash = landHash,
                                    activityHint = "Landscape Orientation Check",
                                    screenshotFile = shotName,
                                    screenWidthPx = rootRect.width().coerceAtLeast(landDm.widthPixels),
                                    screenHeightPx = rootRect.height().coerceAtLeast(landDm.heightPixels),
                                    density = landDm.density,
                                    fontScale = fontScale,
                                    triggerAction = "orientation:locked",
                                    violations = listOf(
                                        RawViolation(
                                            checkClass = "TapLint · OrientationLockCheck",
                                            severity = "Serious",
                                            wcagId = "WCAG 1.3.4",
                                            wcagName = "Orientation",
                                            message = "Screen remained locked to portrait (${rootRect.width()}x${rootRect.height()}) after landscape rotation.",
                                            measured = "Locked portrait (${rootRect.width()}x${rootRect.height()})",
                                            required = "Support both portrait and landscape orientations unless essential",
                                            className = landRoot.className?.toString().orEmpty(),
                                            resourceId = "",
                                            text = "",
                                            contentDescription = "",
                                            bounds = BoundsRect(rootRect.left, rootRect.top, rootRect.right, rootRect.bottom),
                                        ),
                                    ),
                                    nodes = emptyList(),
                                ),
                            )
                        } else {
                            captureCurrentScreen(
                                triggerAction = "orientation:landscape",
                                allowScrollPass = false,
                                enqueueTargets = false,
                                hashSalt = "land",
                            )
                        }
                    }
                } catch (t: Throwable) {
                    Log.w(TAG, "[$passName] Orientation check skipped due to error: ${t.message}")
                } finally {
                    try {
                        device.setOrientationNatural()
                        device.unfreezeRotation()
                        SystemClock.sleep(1_200L)
                        device.waitForIdle(1_200L)
                    } catch (_: Throwable) {
                        // best-effort restore
                    }
                }
            }

            // Audit the settled main/post-login screen and always enqueue its BFS targets
            val rootHash = captureCurrentScreen(
                triggerAction = if (hasPreCrawlSteps) "post-login" else "home",
                allowScrollPass = true,
                enqueueTargets = true,
            )
            if (bfsQueue.isEmpty()) {
                val root = uiAutomation.rootInActiveWindow
                if (root != null && root.packageName?.toString() == targetPackage) {
                    val dm = instrumentation.targetContext.resources.displayMetrics
                    val baseHash = ScreenHasher.compute(root)
                    val nodes = ScreenHasher.collectNodes(root, dm.density)
                    enqueueScreenTargets(baseHash, nodes, dm.widthPixels, dm.heightPixels)
                }
            }

            auditOrientationSupport()

            fun drainBfsQueue(anchorHash: String?) {
                while (bfsQueue.isNotEmpty() && tapsExecuted < maxTaps) {
                    val next = bfsQueue.removeFirst()
                    val currentHash = uiAutomation.rootInActiveWindow?.let { ScreenHasher.compute(it) }

                    // If not on the expected screen, press Back or relaunch to return to BFS parent
                    if (currentHash != next.fromScreenHash) {
                        recordAction("back", 0, 0, "Navigate back")
                        device.pressBack()
                        device.waitForIdle(1_500L)
                        dismissSystemDialogsIfPresent()
                        val afterBackPkg = device.currentPackageName
                        if (afterBackPkg != targetPackage) {
                            launchTarget()
                        }
                    }

                    tapsExecuted++
                    Log.i(TAG, "[$passName] Tap $tapsExecuted/$maxTaps -> ${next.label} (${next.centerX}, ${next.centerY})")
                    try {
                        recordAction("tap", next.centerX, next.centerY, next.label)
                        device.click(next.centerX, next.centerY)
                        device.waitForIdle(1_800L)
                        dismissSystemDialogsIfPresent()

                        val landedHash = captureCurrentScreen("tap:${next.label}")

                        // Recover if tap navigated out of targetPackage
                        if (device.currentPackageName != targetPackage) {
                            recordAction("back", 0, 0, "Return to app")
                            device.pressBack()
                            device.waitForIdle(1_200L)
                            if (device.currentPackageName != targetPackage) {
                                launchTarget()
                            }
                        } else if (landedHash != null && landedHash != anchorHash && landedHash != next.fromScreenHash) {
                            // Dismiss modal / return one level so sibling BFS targets remain reachable
                            recordAction("back", 0, 0, "Back to parent")
                            device.pressBack()
                            device.waitForIdle(1_200L)
                        }
                    } catch (t: Throwable) {
                        Log.w(TAG, "[$passName] Recovering from error during tap ${next.label}: ${t.message}")
                        launchTarget()
                    }
                }
            }

            drainBfsQueue(rootHash)

            // Seed deep links: explicitly jump to high-priority product routes and audit them too
            val seedLinks = preCrawlJson?.optJSONArray("seedDeepLinks")
            if (seedLinks != null && seedLinks.length() > 0) {
                for (i in 0 until seedLinks.length()) {
                    val uri = seedLinks.optString(i).trim()
                    if (uri.isEmpty()) continue
                    openDeepLink(uri)
                    val seedHash = captureCurrentScreen(
                        triggerAction = "deeplink:$uri",
                        allowScrollPass = true,
                        enqueueTargets = tapsExecuted < maxTaps,
                    )
                    drainBfsQueue(seedHash)
                }
            }
        }

        val dmFinal = instrumentation.targetContext.resources.displayMetrics
        val durationMs = SystemClock.elapsedRealtime() - startTime
        val report = CrawlPassReport(
            targetPackage = targetPackage,
            passName = passName,
            fontScale = fontScale,
            androidApi = Build.VERSION.SDK_INT,
            deviceModel = "${Build.MANUFACTURER} ${Build.MODEL}".trim(),
            screenWidthPx = dmFinal.widthPixels,
            screenHeightPx = dmFinal.heightPixels,
            tapsExecuted = tapsExecuted,
            maxTaps = maxTaps,
            durationMs = durationMs,
            screens = auditedScreens,
            tapEvents = tapEvents,
        )

        File(outputDir, "crawl-results.json").writeText(report.toJson().toString(2))
        Log.i(
            TAG,
            "[$passName] Completed: ${auditedScreens.size} unique screens, $tapsExecuted taps in ${durationMs}ms -> ${outputDir.absolutePath}",
        )
    }

    companion object {
        private const val TAG = "TapLintCrawler"
    }
}
