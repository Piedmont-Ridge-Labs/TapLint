package dev.taplint.crawler

import org.json.JSONArray
import org.json.JSONObject

data class BoundsRect(
    val left: Int,
    val top: Int,
    val right: Int,
    val bottom: Int,
) {
    val widthPx: Int get() = (right - left).coerceAtLeast(0)
    val heightPx: Int get() = (bottom - top).coerceAtLeast(0)

    fun toJson(): JSONObject = JSONObject()
        .put("left", left)
        .put("top", top)
        .put("right", right)
        .put("bottom", bottom)
}

data class NodeSnapshot(
    val nodeKey: String,
    val className: String,
    val resourceId: String,
    val text: String,
    val contentDescription: String,
    val isClickable: Boolean,
    val isEnabled: Boolean = true,
    val bounds: BoundsRect,
    val widthDp: Double,
    val heightDp: Double,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("nodeKey", nodeKey)
        .put("className", className)
        .put("resourceId", resourceId)
        .put("text", text)
        .put("contentDescription", contentDescription)
        .put("isClickable", isClickable)
        .put("isEnabled", isEnabled)
        .put("bounds", bounds.toJson())
        .put("widthDp", widthDp)
        .put("heightDp", heightDp)
}

data class RawViolation(
    val checkClass: String,
    val severity: String,
    val wcagId: String,
    val wcagName: String,
    val message: String,
    val measured: String,
    val required: String,
    val className: String,
    val resourceId: String,
    val text: String,
    val contentDescription: String,
    val bounds: BoundsRect,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("checkClass", checkClass)
        .put("severity", severity)
        .put("wcagId", wcagId)
        .put("wcagName", wcagName)
        .put("message", message)
        .put("measured", measured)
        .put("required", required)
        .put("className", className)
        .put("resourceId", resourceId)
        .put("text", text)
        .put("contentDescription", contentDescription)
        .put("bounds", bounds.toJson())
}

data class ScreenAuditRecord(
    val screenIndex: Int,
    val screenHash: String,
    val activityHint: String,
    val screenshotFile: String,
    val screenWidthPx: Int,
    val screenHeightPx: Int,
    val density: Float,
    val fontScale: Float,
    val triggerAction: String,
    val violations: List<RawViolation>,
    val nodes: List<NodeSnapshot>,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("screenIndex", screenIndex)
        .put("screenHash", screenHash)
        .put("activityHint", activityHint)
        .put("screenshotFile", screenshotFile)
        .put("screenWidthPx", screenWidthPx)
        .put("screenHeightPx", screenHeightPx)
        .put("density", density.toDouble())
        .put("fontScale", fontScale.toDouble())
        .put("triggerAction", triggerAction)
        .put("violations", JSONArray().apply { violations.forEach { put(it.toJson()) } })
        .put("nodes", JSONArray().apply { nodes.forEach { put(it.toJson()) } })
}

data class TapEventRecord(
    val index: Int,
    val kind: String,
    val tMs: Long,
    val x: Int,
    val y: Int,
    val x2: Int? = null,
    val y2: Int? = null,
    val label: String,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("index", index)
        .put("kind", kind)
        .put("tMs", tMs)
        .put("x", x)
        .put("y", y)
        .apply {
            if (x2 != null) put("x2", x2)
            if (y2 != null) put("y2", y2)
        }
        .put("label", label)
}

data class CrawlPassReport(
    val targetPackage: String,
    val passName: String,
    val fontScale: Float,
    val androidApi: Int,
    val deviceModel: String,
    val screenWidthPx: Int,
    val screenHeightPx: Int,
    val tapsExecuted: Int,
    val maxTaps: Int,
    val durationMs: Long,
    val screens: List<ScreenAuditRecord>,
    val tapEvents: List<TapEventRecord> = emptyList(),
) {
    fun toJson(): JSONObject = JSONObject()
        .put("targetPackage", targetPackage)
        .put("passName", passName)
        .put("fontScale", fontScale.toDouble())
        .put("androidApi", androidApi)
        .put("deviceModel", deviceModel)
        .put("screenWidthPx", screenWidthPx)
        .put("screenHeightPx", screenHeightPx)
        .put("tapsExecuted", tapsExecuted)
        .put("maxTaps", maxTaps)
        .put("durationMs", durationMs)
        .put("screens", JSONArray().apply { screens.forEach { put(it.toJson()) } })
        .put("tapEvents", JSONArray().apply { tapEvents.forEach { put(it.toJson()) } })
}
