package dev.taplint.crawler

import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo
import java.security.MessageDigest

/**
 * Computes a deterministic SHA-256 screen_hash from visible structural AccessibilityNodeInfo cues
 * so bounded BFS deduplicates already-visited screens without looping on dynamic timestamps.
 */
object ScreenHasher {

    fun compute(root: AccessibilityNodeInfo): String {
        val tokens = mutableListOf<String>()
        collectSignature(root, depth = 0, out = tokens)
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(tokens.joinToString("\n").toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }.take(16)
    }

    fun collectNodes(root: AccessibilityNodeInfo, density: Float): List<NodeSnapshot> {
        val result = mutableListOf<NodeSnapshot>()
        val rect = Rect()
        fun walk(node: AccessibilityNodeInfo, path: String) {
            if (!node.isVisibleToUser) return
            node.getBoundsInScreen(rect)
            val widthPx = rect.width().coerceAtLeast(0)
            val heightPx = rect.height().coerceAtLeast(0)
            val resId = node.viewIdResourceName.orEmpty().substringAfterLast('/')
            val ownText = node.text?.toString().orEmpty()
            val text = if (ownText.isBlank() && node.isClickable) {
                collectDescendantText(node)
            } else {
                ownText
            }
            val ownDesc = node.contentDescription?.toString().orEmpty()
            val desc = if (ownDesc.isBlank() && node.isClickable) {
                collectDescendantContentDescription(node)
            } else {
                ownDesc
            }
            val cls = node.className?.toString().orEmpty()

            if ((widthPx > 0 && heightPx > 0) && (node.isClickable || text.isNotBlank() || desc.isNotBlank() || resId.isNotBlank())) {
                val key = resId.ifBlank { "$cls:$path:${text.take(24)}" }
                result.add(
                    NodeSnapshot(
                        nodeKey = key,
                        className = cls,
                        resourceId = resId,
                        text = text,
                        contentDescription = desc,
                        isClickable = node.isClickable,
                        isEnabled = node.isEnabled,
                        bounds = BoundsRect(rect.left, rect.top, rect.right, rect.bottom),
                        widthDp = kotlin.math.round((widthPx / density) * 10.0) / 10.0,
                        heightDp = kotlin.math.round((heightPx / density) * 10.0) / 10.0,
                    ),
                )
            }
            for (i in 0 until node.childCount) {
                val child = node.getChild(i) ?: continue
                walk(child, "$path/$i")
            }
        }
        walk(root, "0")
        return result
    }

    private fun collectSignature(node: AccessibilityNodeInfo, depth: Int, out: MutableList<String>) {
        if (!node.isVisibleToUser || depth > 14) return
        val cls = node.className?.toString()?.substringAfterLast('.') ?: "View"
        val resId = node.viewIdResourceName.orEmpty().substringAfterLast('/')
        val clickable = if (node.isClickable) "C" else "-"
        val hasText = if (!node.text.isNullOrBlank()) "T:${node.text.toString().take(18)}" else ""
        val hasDesc = if (!node.contentDescription.isNullOrBlank()) "D" else ""
        if (node.isClickable || resId.isNotBlank() || hasText.isNotBlank()) {
            out.add("$depth|$cls|$resId|$clickable|$hasText|$hasDesc")
        }
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            collectSignature(child, depth + 1, out)
        }
    }

    private fun collectDescendantText(node: AccessibilityNodeInfo): String {
        val parts = mutableListOf<String>()
        fun gather(curr: AccessibilityNodeInfo, depth: Int) {
            if (depth > 4) return
            for (i in 0 until curr.childCount) {
                val child = curr.getChild(i) ?: continue
                val t = child.text?.toString()?.trim().orEmpty()
                if (t.isNotBlank()) parts.add(t)
                gather(child, depth + 1)
            }
        }
        gather(node, 0)
        return parts.joinToString(" ").trim()
    }

    private fun collectDescendantContentDescription(node: AccessibilityNodeInfo): String {
        val parts = mutableListOf<String>()
        fun gather(curr: AccessibilityNodeInfo, depth: Int) {
            if (depth > 3) return
            for (i in 0 until curr.childCount) {
                val child = curr.getChild(i) ?: continue
                val d = child.contentDescription?.toString()?.trim().orEmpty()
                if (d.isNotBlank()) parts.add(d)
                gather(child, depth + 1)
            }
        }
        gather(node, 0)
        return parts.joinToString(" ").trim()
    }
}
