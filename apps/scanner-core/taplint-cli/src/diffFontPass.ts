import { buildSourceIndex, resolveViolationSource } from './sourceMapper.js';
import type {
  AnnotatedViolation,
  BoundsRect,
  CrawlPassReport,
  RawViolation,
  ScreenAuditRecord,
  SourceLocation,
} from './types.js';

function formatBounds(b: BoundsRect): string {
  return `[${b.left}, ${b.top}][${b.right}, ${b.bottom}]`;
}

function buildComposeDiff(
  wcagId: string,
  checkClass: string,
  resourceTag: string,
  measured: string,
  sourceLocation?: SourceLocation,
): string {
  const isXml = sourceLocation?.isXml ?? false;
  const locHeader = sourceLocation
    ? `${sourceLocation.filePath}:${sourceLocation.line} (${resourceTag || 'node'})`
    : `${resourceTag || 'node'}`;

  if (wcagId.includes('Android 48dp') || wcagId.includes('2.5')) {
    if (isXml) {
      return [
        `// ${locHeader} — measured ${measured}`,
        '- android:layout_width="32dp"',
        '- android:layout_height="32dp"',
        '+ android:minWidth="48dp"',
        '+ android:minHeight="48dp"',
      ].join('\n');
    }
    const dimMatch = measured.match(/(\d+)dp\s*x\s*(\d+)dp/);
    const beforeSize = dimMatch
      ? dimMatch[1] === dimMatch[2]
        ? `- Modifier.size(${dimMatch[1]}.dp)`
        : `- Modifier.size(width = ${dimMatch[1]}.dp, height = ${dimMatch[2]}.dp)`
      : '- Modifier.size(32.dp)';
    return [
      `// ${locHeader} — measured ${measured}`,
      beforeSize,
      '+ Modifier',
      '+     .minimumInteractiveComponentSize()',
      '+     .sizeIn(minWidth = 48.dp, minHeight = 48.dp)',
    ].join('\n');
  }
  if (checkClass.includes('ClassNameCheck')) {
    return [
      `// ${locHeader} — ${measured}`,
      '- // R8/ProGuard obfuscated custom View className breaks TalkBack role announcement',
      '+ override fun getAccessibilityClassName(): CharSequence = android.view.View::class.java.name',
      '+ // Or in Compose: Modifier.semantics { role = Role.Button }',
    ].join('\n');
  }
  if (checkClass.includes('DuplicateSpeakable') || wcagId.includes('2.4.6')) {
    if (isXml) {
      return [
        `// ${locHeader} — ${measured}`,
        '  <ImageButton',
        `      android:id="@+id/${resourceTag || 'overflow_btn'}"`,
        '-     android:contentDescription="@string/more_options"',
        '+     android:contentDescription="@string/cd_more_options_for_item" />',
      ].join('\n');
    }
    return [
      `// ${locHeader} — ${measured}`,
      '  IconButton(onClick = onOpenMenu) {',
      '      Icon(',
      '          imageVector = Icons.Outlined.MoreVert,',
      '-         contentDescription = stringResource(R.string.more_options),',
      '+         contentDescription = stringResource(R.string.cd_more_options_for_item, itemTitle),',
      '      )',
      '  }',
    ].join('\n');
  }
  if (wcagId.includes('4.1.2')) {
    if (isXml) {
      return [
        `// ${locHeader} — missing accessible name`,
        '  <ImageButton',
        `      android:id="@+id/${resourceTag || 'action_btn'}"`,
        '-     android:contentDescription="@null"',
        '+     android:contentDescription="@string/cd_action_label" />',
      ].join('\n');
    }
    return [
      `// ${locHeader} — missing accessible name`,
      '  Icon(',
      '      imageVector = Icons.Outlined.Download,',
      '-     contentDescription = null,',
      '+     contentDescription = stringResource(R.string.cd_action_label),',
      '  )',
    ].join('\n');
  }
  if (wcagId.includes('1.4.11')) {
    const colorMatch = measured.match(/(\d+\.\d+:1)\s*\((#[0-9A-F]{6})\s+on\s+(#[0-9A-F]{6})\)/i);
    const fgHex = colorMatch ? colorMatch[2].slice(1).toUpperCase() : '999999';
    const bgHex = colorMatch ? colorMatch[3].toUpperCase() : '#FFFFFF';
    const ratioStr = colorMatch ? colorMatch[1] : '< 3.0:1';
    if (isXml) {
      return [
        `// ${locHeader} — UI icon contrast ${measured}`,
        '  <ImageButton',
        `      android:id="@+id/${resourceTag || 'action_icon'}"`,
        `-     app:tint="#${fgHex}" <!-- ${ratioStr} on ${bgHex} -->`,
        `+     app:tint="#595959" <!-- >= 3.0:1 WCAG 1.4.11 on ${bgHex} --> />`,
      ].join('\n');
    }
    return [
      `// ${locHeader} — UI icon contrast ${measured}`,
      '  Icon(',
      '      imageVector = icon,',
      '      contentDescription = label,',
      `-     tint = Color(0xFF${fgHex}), // ${ratioStr} on ${bgHex}`,
      `+     tint = Color(0xFF595959), // >= 3.0:1 WCAG 1.4.11 on ${bgHex}`,
      '  )',
    ].join('\n');
  }
  if (wcagId.includes('1.4.3')) {
    const colorMatch = measured.match(/(\d+\.\d+:1)\s*\((#[0-9A-F]{6})\s+on\s+(#[0-9A-F]{6})\)/i);
    const fgHex = colorMatch ? colorMatch[2].slice(1).toUpperCase() : '999999';
    const bgHex = colorMatch ? colorMatch[3].toUpperCase() : '#FFFFFF';
    const ratioStr = colorMatch ? colorMatch[1] : '2.85:1';
    if (isXml) {
      return [
        `// ${locHeader} — measured ${measured}`,
        '  <TextView',
        `      android:id="@+id/${resourceTag || 'policy_note'}"`,
        `-     android:textColor="#${fgHex}" <!-- ${ratioStr} on ${bgHex} -->`,
        `+     android:textColor="#595959" <!-- >= 4.5:1 WCAG AA on ${bgHex} --> />`,
      ].join('\n');
    }
    return [
      `// ${locHeader} — measured ${measured}`,
      '  Text(',
      '      text = policyCopy,',
      `-     color = Color(0xFF${fgHex}) // ${ratioStr} on ${bgHex}`,
      `+     color = Color(0xFF595959) // >= 4.5:1 WCAG AA contrast on ${bgHex}`,
      '  )',
    ].join('\n');
  }
  if (wcagId.includes('1.4.4')) {
    if (isXml) {
      return [
        `// ${locHeader} — clips text at 200% font_scale`,
        '  <Button',
        `      android:id="@+id/${resourceTag || 'primary_btn'}"`,
        '-     android:layout_height="40dp"',
        '+     android:layout_height="wrap_content"',
        '+     android:minHeight="48dp" />',
      ].join('\n');
    }
    return [
      `// ${locHeader} — clips text at 200% font_scale`,
      '  Button(',
      '      modifier = Modifier',
      '          .fillMaxWidth()',
      '-         .height(40.dp),',
      '+         .defaultMinSize(minHeight = 48.dp),',
      '+     contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),',
      '  ) {',
      '      Text(',
      '          text = label,',
      '-         maxLines = 1,',
      '-         overflow = TextOverflow.Clip,',
      '+         softWrap = true,',
      '      )',
      '  }',
    ].join('\n');
  }
  if (wcagId.includes('1.3.4')) {
    return [
      `// ${locHeader} — screen locked orientation (${measured})`,
      '  <activity',
      '-     android:screenOrientation="portrait" />',
      '+     android:screenOrientation="unspecified" />',
    ].join('\n');
  }
  if (wcagId.includes('2.4.3')) {
    if (isXml) {
      return [
        `// ${locHeader} — ${measured}`,
        '- <!-- Lower control appears earlier in XML/accessibility tree than this control -->',
        '+ <!-- Reorder sibling views to match top-to-bottom visual order, or set: -->',
        `+ android:accessibilityTraversalAfter="@+id/${resourceTag || 'previous_control'}"`,
      ].join('\n');
    }
    return [
      `// ${locHeader} — ${measured}`,
      '- // TalkBack focus jumps backwards vertically across controls in the same column',
      '+ Modifier.semantics { isTraversalGroup = true }',
      '+ // Or assign explicit Modifier.semantics { traversalIndex = ... } in top-to-bottom order',
    ].join('\n');
  }
  return `// Remediate ${wcagId} on ${locHeader} (${measured})`;
}

export function classifyTouchTarget(measured: string): {
  wcagId: string;
  wcagName: string;
  severity: 'Serious' | 'Moderate';
  required: string;
} {
  const dimMatch = measured.match(/(\d+)\s*dp\s*x\s*(\d+)\s*dp/i);
  const wDp = dimMatch ? Number(dimMatch[1]) : 0;
  const hDp = dimMatch ? Number(dimMatch[2]) : 0;
  const hasDims = wDp > 0 && hDp > 0;
  const minDim = hasDims ? Math.min(wDp, hDp) : -1;

  if (hasDims && minDim < 24) {
    return {
      wcagId: 'Android 48dp / WCAG 2.5.8',
      wcagName: 'Touch Target Size (Android; potential WCAG 2.5.8 AA / 2.5.5 AAA)',
      severity: 'Serious',
      required: '48dp x 48dp (Android); 24px AA / 44px AAA (WCAG, exceptions apply)',
    };
  }
  if (hasDims && minDim < 44) {
    return {
      wcagId: 'Android 48dp / WCAG 2.5.5',
      wcagName: 'Touch Target Size (Android; potential WCAG 2.5.5 AAA)',
      severity: 'Serious',
      required: '48dp x 48dp (Android); 44px AAA (WCAG 2.5.5, exceptions apply)',
    };
  }
  return {
    wcagId: 'Android 48dp',
    wcagName: 'Touch Target Size (Android Guideline)',
    severity: 'Moderate',
    required: '48dp x 48dp (Android recommendation)',
  };
}

function deriveTitle(v: RawViolation): string {
  if (v.checkClass.includes('TouchTargetSize') || v.wcagId.includes('Android 48dp') || v.wcagId.includes('2.5')) {
    if (v.wcagId.includes('2.5.8')) {
      return `Touch target ${v.measured} below 48dp Android guideline (potential WCAG 2.5.8 AA)`;
    }
    if (v.wcagId.includes('2.5.5')) {
      return `Touch target ${v.measured} below 48dp Android guideline (potential WCAG 2.5.5 AAA)`;
    }
    return `Touch target ${v.measured} below 48dp Android guideline`;
  }
  if (v.checkClass.includes('ClassNameCheck')) {
    return `Obfuscated accessibility className (${v.measured})`;
  }
  if (v.checkClass.includes('DuplicateSpeakable') || v.wcagId.includes('2.4.6')) {
    return v.measured && v.measured.startsWith('Duplicate clickable label')
      ? v.measured
      : 'Duplicate clickable label across sibling controls';
  }
  if (v.wcagId.includes('4.1.2')) return 'Missing contentDescription on interactive icon button';
  if (v.wcagId.includes('1.4.11')) return `Low non-text icon contrast (${v.measured})`;
  if (v.wcagId.includes('1.4.3')) return `Low text contrast (${v.measured})`;
  if (v.wcagId.includes('1.4.4')) return 'Button label clipped at 200% system font scale';
  if (v.wcagId.includes('1.3.4')) return 'Screen locked to portrait orientation (WCAG 1.3.4)';
  if (v.wcagId.includes('2.4.3')) {
    return v.measured && v.measured.startsWith('Focus jumps up')
      ? v.measured
      : 'Broken TalkBack focus traversal order';
  }
  return v.message || v.wcagName;
}

const LAYOUT_CONTAINER_CLASSES = new Set([
  'LinearLayout',
  'LinearLayoutCompat',
  'FrameLayout',
  'RelativeLayout',
  'ConstraintLayout',
  'CoordinatorLayout',
  'RecyclerView',
  'ListView',
  'ScrollView',
  'NestedScrollView',
  'HorizontalScrollView',
  'ViewGroup',
  'Toolbar',
  'TabLayout',
  'ActionBar',
  'CardView',
  'MaterialCardView',
  'EditText',
  'AppCompatEditText',
  'TextInputEditText',
]);

function isLeafButtonOrTextWidget(className: string): boolean {
  const simple = className.split('.').pop() || '';
  if (!simple) return true;
  if (LAYOUT_CONTAINER_CLASSES.has(simple)) return false;
  if (
    simple.endsWith('Layout') ||
    simple.endsWith('ViewGroup') ||
    simple.endsWith('Container') ||
    simple.endsWith('EditText')
  ) {
    return false;
  }
  return true;
}

const FOCUS_ORDER_CONTAINER_CLASSES = new Set([
  'LinearLayout',
  'LinearLayoutCompat',
  'FrameLayout',
  'RelativeLayout',
  'ConstraintLayout',
  'CoordinatorLayout',
  'RecyclerView',
  'ListView',
  'ScrollView',
  'NestedScrollView',
  'HorizontalScrollView',
  'ViewGroup',
  'Toolbar',
  'TabLayout',
  'ActionBar',
  'CardView',
  'MaterialCardView',
  'FloatingActionButton',
  'ExtendedFloatingActionButton',
]);

function isInteractiveFocusControl(className: string): boolean {
  const simple = className.split('.').pop() || '';
  if (!simple) return false;
  if (FOCUS_ORDER_CONTAINER_CLASSES.has(simple)) return false;
  if (
    simple.endsWith('Layout') ||
    simple.endsWith('ViewGroup') ||
    simple.endsWith('Container') ||
    simple.endsWith('FloatingActionButton')
  ) {
    return false;
  }
  return true;
}

/**
 * Merges Pass 1 (1.0x) and Pass 2 (2.0x) crawl results and runs cross-pass font-scale comparison
 * to flag buttons or text containers that fail to expand when system font_scale doubles to 2.0.
 */
export function mergeAndAnalyzePasses(
  pass1: CrawlPassReport,
  pass2: CrawlPassReport,
  options: { sourceDir?: string } = {},
): AnnotatedViolation[] {
  const sourceIndex = options.sourceDir ? buildSourceIndex(options.sourceDir) : undefined;
  const results: AnnotatedViolation[] = [];
  const seenKeys = new Set<string>();
  let nextId = 1;

  const pushFinding = (
    screen: ScreenAuditRecord,
    passDir: 'pass1' | 'pass2',
    passLabel: 'Pass 1 (1.0x)' | 'Pass 2 (2.0x Font Scale)',
    raw: RawViolation,
  ) => {
    const simpleClass = raw.className.split('.').pop() || 'View';
    // Defense-in-depth: normalize DuplicateSpeakableTextCheck even if emitted by an older crawler APK
    let normalizedRaw = raw;
    if (raw.checkClass.includes('DuplicateSpeakable')) {
      const dupMatch = raw.message.match(/speakable text:\s*"([^"]+)"/i);
      const dupMeasured = dupMatch?.[1]
        ? `Duplicate clickable label: "${dupMatch[1].trim()}"`
        : raw.measured && raw.measured !== 'contentDescription = null'
          ? raw.measured
          : 'Duplicate clickable label';
      normalizedRaw = {
        ...raw,
        severity: 'Serious',
        wcagId: 'WCAG 2.4.6',
        wcagName: 'Headings and Labels',
        measured: dupMeasured,
        required: 'Unique descriptive label per action',
      };
    }

    // Defense-in-depth: normalize TouchTargetSizeCheck so Android 48dp is separated from WCAG 2.5.8 (24px AA) and 2.5.5 (44px AAA)
    if (raw.checkClass.includes('TouchTargetSize')) {
      const targetInfo = classifyTouchTarget(raw.measured || '');
      normalizedRaw = {
        ...raw,
        severity: targetInfo.severity,
        wcagId: targetInfo.wcagId,
        wcagName: targetInfo.wcagName,
        required: targetInfo.required,
      };
    }

    // Defense-in-depth: skip ClassNameCheck false positives on standard Material / AndroidX widgets
    if (
      normalizedRaw.checkClass.includes('ClassNameCheck') &&
      (normalizedRaw.className.startsWith('com.google.android.material.') ||
        normalizedRaw.className.startsWith('androidx.') ||
        normalizedRaw.measured.includes('com.google.android.material.') ||
        normalizedRaw.measured.includes('androidx.'))
    ) {
      return;
    }

    // Defense-in-depth: skip empty scroll/list containers on SpeakableTextPresentCheck and EditText placeholders on 1.4.4
    if (
      !normalizedRaw.checkClass.includes('DuplicateSpeakable') &&
      normalizedRaw.checkClass.includes('SpeakableText') &&
      (simpleClass === 'RecyclerView' || simpleClass === 'ListView' || simpleClass === 'ScrollView')
    ) {
      return;
    }
    if (normalizedRaw.wcagId.includes('1.4.4') && simpleClass.endsWith('EditText')) {
      return;
    }

    const key = normalizedRaw.resourceId
      ? `${normalizedRaw.wcagId}|${normalizedRaw.resourceId}`
      : `${normalizedRaw.wcagId}|${normalizedRaw.className}|${normalizedRaw.measured}|${Math.round(normalizedRaw.bounds.top / 40)}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);

    const id = nextId++;
    const annotatedFile = `annotated/${passDir}-${screen.screenshotFile}`;
    const sourceLocation = resolveViolationSource(sourceIndex, {
      resourceId: normalizedRaw.resourceId,
      text: normalizedRaw.text,
      contentDescription: normalizedRaw.contentDescription,
      wcagId: normalizedRaw.wcagId,
      measured: normalizedRaw.measured,
      checkClass: normalizedRaw.checkClass,
    });

    const rawSnippet = (normalizedRaw.text || normalizedRaw.contentDescription || '').replace(/\s+/g, ' ').trim();
    const targetLabel = rawSnippet
      ? `${simpleClass} "${rawSnippet.length > 48 ? `${rawSnippet.slice(0, 47)}…` : rawSnippet}"${normalizedRaw.resourceId ? ` (#${normalizedRaw.resourceId})` : ''}`
      : `${simpleClass}${normalizedRaw.resourceId ? ` (#${normalizedRaw.resourceId})` : ''}`;

    const useVerbatim = Boolean(sourceLocation?.verbatimDiff);
    const composeDiff =
      sourceLocation?.verbatimDiff ??
      buildComposeDiff(
        normalizedRaw.wcagId,
        normalizedRaw.checkClass,
        normalizedRaw.resourceId,
        normalizedRaw.measured,
        sourceLocation,
      );

    results.push({
      id,
      diffSource: useVerbatim ? 'verbatim' : 'template',
      screenHash: screen.screenHash,
      screenLabel: screen.activityHint,
      screenshotFile: `${passDir}/${screen.screenshotFile}`,
      annotatedScreenshotFile: annotatedFile,
      passDetected: passLabel,
      severity:
        normalizedRaw.severity === 'Critical'
          ? 'Critical'
          : normalizedRaw.severity === 'Moderate'
            ? 'Moderate'
            : 'Serious',
      wcagId: normalizedRaw.wcagId,
      wcagName: normalizedRaw.wcagName,
      checkEngine: normalizedRaw.checkClass,
      title: deriveTitle(normalizedRaw),
      measured: normalizedRaw.measured,
      required: normalizedRaw.required,
      resourceTag: normalizedRaw.resourceId || simpleClass || 'node',
      targetLabel,
      className: normalizedRaw.className,
      bounds: normalizedRaw.bounds,
      boundsPx: formatBounds(normalizedRaw.bounds),
      ...(sourceLocation ? { sourceLocation } : {}),
      composeDiff,
    });
  };

  // 1. Collect Pass 1 (1.0x) ATF violations
  for (const screen of pass1.screens) {
    for (const v of screen.violations) {
      pushFinding(screen, 'pass1', 'Pass 1 (1.0x)', v);
    }
  }

  // 2. Collect Pass 2 (2.0x) on-device violations (always referencing pass2's real screenshot)
  for (const screen of pass2.screens) {
    for (const v of screen.violations) {
      pushFinding(screen, 'pass2', 'Pass 2 (2.0x Font Scale)', v);
    }
  }

  // 3. Cross-pass delta check: compare clickable text nodes between 1.0x and 2.0x.
  // Prefer fully in-viewport (non-edge-clipped) captures so scrolled Pass 2 views measure true height
  // and render crisp red bounding boxes around the full button instead of an edge sliver.
  const isFullyInViewport = (screen: ScreenAuditRecord, b: BoundsRect) =>
    b.top >= 24 && b.bottom <= screen.screenHeightPx - 24;

  const pass1NodesByKey = new Map<string, { heightDp: number; text: string; fullyVisible: boolean }>();
  for (const screen of pass1.screens) {
    for (const n of screen.nodes) {
      if (n.isClickable && n.text.length >= 16 && n.text.length <= 80 && isLeafButtonOrTextWidget(n.className)) {
        const lookupKey = n.resourceId || n.text;
        const fullyVisible = isFullyInViewport(screen, n.bounds);
        const existing = pass1NodesByKey.get(lookupKey);
        if (!existing || (!existing.fullyVisible && fullyVisible)) {
          pass1NodesByKey.set(lookupKey, { heightDp: n.heightDp, text: n.text, fullyVisible });
        }
      }
    }
  }

  const bestPass2Candidates = new Map<
    string,
    { screen: ScreenAuditRecord; node: ScreenAuditRecord['nodes'][number]; fullyVisible: boolean }
  >();
  for (const screen of pass2.screens) {
    for (const n of screen.nodes) {
      if (!n.isClickable || n.text.length < 16 || n.text.length > 80 || !isLeafButtonOrTextWidget(n.className)) continue;
      const lookupKey = n.resourceId || n.text;
      const fullyVisible = isFullyInViewport(screen, n.bounds);
      const existing = bestPass2Candidates.get(lookupKey);
      if (!existing || (!existing.fullyVisible && fullyVisible)) {
        bestPass2Candidates.set(lookupKey, { screen, node: n, fullyVisible });
      }
    }
  }

  for (const [lookupKey, { screen, node: n }] of bestPass2Candidates.entries()) {
    const base = pass1NodesByKey.get(lookupKey);
    // Estimate whether the label actually needs to wrap onto 2 lines at 200% font_scale (~14.5dp/char).
    // A wide 400dp TextView link like "Learn more about Wikipedia" (26 chars -> ~377dp) fits cleanly on
    // 1 line inside a 48dp touch box without clipping; a narrower/longer button or <44dp fixed height clips.
    const estimated200TextWidthDp = n.text.length * 13.5;
    const innerWidthDp = Math.max(80, n.widthDp - 32);
    const requiresWrapAt200 = estimated200TextWidthDp > innerWidthDp;
    const stayedFixedHeight = base
      ? n.heightDp <= base.heightDp * 1.12 &&
        (n.heightDp <= 44 || (n.heightDp <= 52 && requiresWrapAt200))
      : n.heightDp <= 44;
    if (stayedFixedHeight) {
      pushFinding(screen, 'pass2', 'Pass 2 (2.0x Font Scale)', {
        checkClass: 'TapLint Host Cross-Pass · FontScale200DeltaCheck',
        severity: 'Critical',
        wcagId: 'WCAG 1.4.4',
        wcagName: 'Resize Text',
        message: `Clickable button "${n.text}" stayed fixed at ${n.heightDp}dp when system font_scale doubled to 2.0x.`,
        measured: `Fixed height(${n.heightDp}dp) at 200% font_scale`,
        required: 'Reflowable height >= 48dp without label clipping at 200% font scale',
        className: n.className,
        resourceId: n.resourceId,
        text: n.text,
        contentDescription: n.contentDescription,
        bounds: n.bounds,
      });
    }
  }

  // 4. Spatial Focus Order Check (WCAG 2.4.3): detect backward vertical TalkBack focus jumps
  // within the same visual column in Pass 1 (e.g., lower CheckBox traversed before higher EditText).
  for (const screen of pass1.screens) {
    const density = screen.density > 0 ? screen.density : 3;
    const chromeMarginPx = Math.round(96 * density);
    const minJumpUpPx = Math.round(48 * density);
    const rowOverlapSlackPx = Math.round(16 * density);

    const focusables = screen.nodes.filter((n) => {
      if (!n.isClickable || !isInteractiveFocusControl(n.className)) return false;
      const w = n.bounds.right - n.bounds.left;
      const h = n.bounds.bottom - n.bounds.top;
      if (w <= 0 || h <= 0) return false;
      return n.bounds.top >= chromeMarginPx && n.bounds.bottom <= screen.screenHeightPx - chromeMarginPx;
    });

    for (let i = 1; i < focusables.length; i++) {
      const prev = focusables[i - 1];
      const curr = focusables[i];
      const prevW = prev.bounds.right - prev.bounds.left;
      const currW = curr.bounds.right - curr.bounds.left;
      const overlapX = Math.min(prev.bounds.right, curr.bounds.right) - Math.max(prev.bounds.left, curr.bounds.left);
      if (overlapX < 0.5 * Math.min(prevW, currW)) continue;

      const jumpUpPx = prev.bounds.top - curr.bounds.top;
      if (jumpUpPx >= minJumpUpPx && curr.bounds.bottom <= prev.bounds.top + rowOverlapSlackPx) {
        const jumpUpDp = Math.round(jumpUpPx / density);
        const prevName = prev.text || prev.contentDescription || prev.resourceId || prev.className.split('.').pop() || 'previous control';
        const currName = curr.text || curr.contentDescription || curr.resourceId || curr.className.split('.').pop() || 'control';
        pushFinding(screen, 'pass1', 'Pass 1 (1.0x)', {
          checkClass: 'TapLint · SpatialFocusOrderCheck',
          severity: 'Serious',
          wcagId: 'WCAG 2.4.3',
          wcagName: 'Focus Order',
          message: `TalkBack focus jumps up ${jumpUpDp}dp from "${prevName}" (y=${prev.bounds.top}) to "${currName}" (y=${curr.bounds.top}) in the same column.`,
          measured: `Focus jumps up ${jumpUpDp}dp from "${prevName}" to "${currName}"`,
          required: 'Top-to-bottom, left-to-right visual focus traversal order',
          className: curr.className,
          resourceId: curr.resourceId,
          text: curr.text,
          contentDescription: curr.contentDescription,
          bounds: curr.bounds,
        });
      }
    }
  }

  return results;
}
