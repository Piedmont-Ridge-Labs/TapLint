export interface BoundsRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface NodeSnapshot {
  nodeKey: string;
  className: string;
  resourceId: string;
  text: string;
  contentDescription: string;
  isClickable: boolean;
  isEnabled?: boolean;
  bounds: BoundsRect;
  widthDp: number;
  heightDp: number;
}

export interface RawViolation {
  checkClass: string;
  severity: 'Critical' | 'Serious' | 'Moderate' | string;
  wcagId: string;
  wcagName: string;
  message: string;
  measured: string;
  required: string;
  className: string;
  resourceId: string;
  text: string;
  contentDescription: string;
  bounds: BoundsRect;
}

export interface ScreenAuditRecord {
  screenIndex: number;
  screenHash: string;
  activityHint: string;
  screenshotFile: string;
  screenWidthPx: number;
  screenHeightPx: number;
  density: number;
  fontScale: number;
  triggerAction: string;
  violations: RawViolation[];
  nodes: NodeSnapshot[];
}

export interface TapEventRecord {
  index: number;
  kind: 'tap' | 'onboarding' | 'swipe' | 'back' | 'dialog' | 'precrawl' | 'deeplink' | string;
  tMs: number;
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  label: string;
}

export type PreCrawlStep =
  | { action: 'deepLink'; uri: string; optional?: boolean }
  | { action: 'tapText'; text: string; optional?: boolean }
  | { action: 'tapId'; resourceId: string; optional?: boolean }
  | {
      action: 'typeText';
      targetId?: string;
      targetText?: string;
      value?: string;
      valueEnv?: string;
      secret?: boolean;
      optional?: boolean;
    }
  | { action: 'waitForText'; text: string; timeoutMs?: number; optional?: boolean }
  | { action: 'pressBack' }
  | { action: 'sleep'; ms: number };

export interface PreCrawlRecipe {
  name?: string;
  steps: PreCrawlStep[];
  seedDeepLinks?: string[];
}

export interface ResolvedPreCrawlPayload {
  name: string;
  steps: Array<Record<string, unknown>>;
  seedDeepLinks: string[];
}

export interface CrawlPassReport {
  targetPackage: string;
  passName: string;
  fontScale: number;
  androidApi: number;
  deviceModel: string;
  screenWidthPx?: number;
  screenHeightPx?: number;
  tapsExecuted: number;
  maxTaps: number;
  durationMs: number;
  screens: ScreenAuditRecord[];
  tapEvents?: TapEventRecord[];
}

export interface SuggestedPatch {
  startLine: number;
  endLine: number;
  code: string;
}

export interface SourceLocation {
  filePath: string;
  line: number;
  endLine?: number;
  isXml: boolean;
  matchedBy: 'resourceId' | 'text' | 'contentDescription';
  verbatimDiff?: string;
  suggestedPatch?: SuggestedPatch;
}

export type FailOnLevel = 'any' | 'serious' | 'critical';

export interface BaselineSummary {
  baselinePath: string;
  failOn: FailOnLevel;
  newCount: number;
  existingCount: number;
  resolvedCount: number;
  blockingCount: number;
}

export interface AnnotatedViolation {
  id: number;
  fingerprint?: string;
  baselineStatus?: 'new' | 'existing';
  diffSource?: 'verbatim' | 'template';
  screenHash: string;
  screenLabel: string;
  screenshotFile: string;
  annotatedScreenshotFile: string;
  passDetected: 'Pass 1 (1.0x)' | 'Pass 2 (2.0x Font Scale)';
  severity: 'Critical' | 'Serious' | 'Moderate';
  wcagId: string;
  wcagName: string;
  checkEngine: string;
  title: string;
  measured: string;
  required: string;
  resourceTag: string;
  targetLabel?: string;
  className: string;
  bounds: BoundsRect;
  boundsPx: string;
  sourceLocation?: SourceLocation;
  composeDiff: string;
}

export interface TapLintReport {
  schemaVersion: string;
  tool: string;
  generatedAt: string;
  target: {
    packageName: string;
    apkPath: string;
    sourceRootPrefix?: string;
  };
  environment: {
    androidApi: number;
    deviceModel: string;
    passes: Array<{
      passName: string;
      fontScale: number;
      screensCrawled: number;
      tapsExecuted: number;
      durationMs: number;
    }>;
  };
  summary: {
    wcagStandard: string;
    regulatoryScope: string[];
    readinessScore: number;
    status: 'PASSED' | 'FAILED';
    totalScreensCrawled: number;
    cleanScreens: number;
    violationsCount: number;
    criticalCount: number;
    seriousCount: number;
    baseline?: BaselineSummary;
  };
  annotatedScreenshots: Array<{
    screenHash: string;
    screenLabel: string;
    passName: string;
    file: string;
    violationIds: number[];
  }>;
  recordings?: Array<{
    passName: string;
    file: string;
    sizeBytes: number;
    screenWidthPx?: number;
    screenHeightPx?: number;
    tapEvents?: TapEventRecord[];
  }>;
  violations: AnnotatedViolation[];
}
