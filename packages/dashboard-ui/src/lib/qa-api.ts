export interface LiveQaStatusSnapshot {
  runId: string | null
  appName: string
  appVersion: string
  deviceModel: string
  androidVersion: string
  status: 'idle' | 'running' | 'paused' | 'stopped' | 'completed' | 'failed'
  currentScreen: string | null
  currentFeature: string | null
  currentTestCase: string | null
  currentStep: string | null
  currentAiAction: string | null
  liveScreenshotRef: string | null
  progressPercent: number
  elapsedMs: number
  remainingBudgetMs: number
  totalPlanned: number
  completed: number
  passed: number
  failed: number
  blocked: number
  remaining: number
  totalBugs: number
  criticalBugs: number
  highBugs: number
  mediumBugs: number
  lowBugs: number
  screenCoveragePercent: number
  featureCoveragePercent: number
  elementCoveragePercent: number
  recoveryAttempts: number
  crashCount: number
  anrCount: number
  lastReportId: string | null
  updatedAt: string
}

export interface QaBugRecord {
  bugId: string
  runId: string
  title: string
  description: string
  appName?: string
  appPackage?: string
  appVersion?: string
  featureName?: string
  screenName?: string
  bugCategory: string
  issueClassification:
    | 'confirmed-app-bug'
    | 'suspected-app-bug'
    | 'automation-failure'
    | 'environment-failure'
    | 'configuration-failure'
    | 'ai-model-failure'
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'
  priority: 'P0' | 'P1' | 'P2' | 'P3'
  severityReason: string
  preconditions: string[]
  stepsToReproduce: string[]
  expectedResult?: string
  actualResult: string
  screenshotBefore?: string
  screenshotAfter?: string
  screenRecording?: string
  androidLogcat?: string
  stackTrace?: string
  deviceModel?: string
  androidVersion?: string
  timestamp: string
  reproductionStatus: 'reproducible' | 'intermittent' | 'unverified'
  occurrenceCount: number
  recoveryStatus: string
  supportingEvidence: string[]
  recommendedAction: string
  affectedTestIds: string[]
  editableNotes?: string
}

export interface FinalQaReportSummary {
  reportId: string
  createdAt: string
  runId: string
  executiveSummary: {
    appName: string
    appVersion: string
    deviceInfo: string
    startedAt: string
    endedAt: string
    durationMs: number
    verdict: string
    completionStatus: string
  }
  testExecutionSummary: {
    totalPlanned: number
    totalExecuted: number
    passed: number
    failed: number
    blocked: number
    skipped: number
    untested: number
    cancelled: number
    timeout: number
    passPercentage: number
  }
  bugSummary: {
    totalUniqueConfirmedBugs: number
    totalSuspectedIssues: number
    totalBugOccurrences: number
    criticalBugs: number
    highBugs: number
    mediumBugs: number
    lowBugs: number
    totalCrashes: number
    totalAnrs: number
    automationFailures: number
    environmentFailures: number
  }
  coverageSummary: {
    totalDiscoveredScreens: number
    totalTestedScreens: number
    totalDiscoveredFeatures: number
    totalTestedFeatures: number
    screenCoveragePercent: number
    featureCoveragePercent: number
    elementCoveragePercent: number
    requestedTestCoveragePercent: number
    remainingUntestedFeatures: Array<{ feature: string; reason: string }>
    incompleteCoverageReasons: string[]
  }
  testCases: Array<{
    testCaseId: string
    name: string
    featureName?: string
    status: string
    durationMs: number
    error?: string
  }>
  confirmedBugs: QaBugRecord[]
  suspectedIssues: QaBugRecord[]
  automationFailures: QaBugRecord[]
  environmentIssues: QaBugRecord[]
  developerRecommendations: string[]
}

export interface ComprehensiveQaSettings {
  comprehensiveMode: boolean
  continueOnFailure: boolean
  autoRecovery: boolean
  autonomousExploration: boolean
  autoBugDetection: boolean
  duplicateBugDetection: boolean
  autoCheckpoint: boolean
  autoReportGeneration: boolean
  maxActionsPerStep: number
  maxPlannerCallsPerStep: number
  previousStepsContext: number
  maxRecoveryRetries: number
  stepTimeout: string
  testTimeout: string
  navigationTimeout: string
  runTimeout: string
  visionSupport: boolean
  largestScreenshot: string
  longestScreenshotEdge: number
  screenshotOnFailure: boolean
  screenshotBeforeAction: boolean
  screenRecording: boolean
  logcatCollection: boolean
  performanceMonitoring: boolean
  modules: {
    functional: boolean
    ui: boolean
    negative: boolean
    boundary: boolean
    accessibility: boolean
    performance: boolean
    stability: boolean
    advertisement: boolean
    permission: boolean
    network: boolean
    screenRotation: boolean
    exploratory: boolean
    memoryMonitoring: boolean
  }
}

export async function fetchLiveQaStatus(): Promise<LiveQaStatusSnapshot> {
  const res = await fetch('/api/qa/live/status')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = (await res.json()) as { status: LiveQaStatusSnapshot }
  return data.status
}

export async function controlLiveQa(
  action: 'start' | 'pause' | 'resume' | 'stop' | 'resume-interrupted' | 'retry-failed' | 'run-remaining',
  body?: Record<string, unknown>,
): Promise<{ ok: boolean; status?: LiveQaStatusSnapshot; report?: FinalQaReportSummary | null; error?: string }> {
  const res = await fetch(`/api/qa/live/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  return (await res.json()) as {
    ok: boolean
    status?: LiveQaStatusSnapshot
    report?: FinalQaReportSummary | null
    error?: string
  }
}

export async function fetchQaIssues(params: Record<string, string | undefined> = {}): Promise<QaBugRecord[]> {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v) sp.set(k, v)
  }
  const res = await fetch(`/api/qa/issues?${sp.toString()}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = (await res.json()) as { issues: QaBugRecord[] }
  return data.issues
}

export async function fetchQaReports(runId?: string): Promise<FinalQaReportSummary[]> {
  const sp = new URLSearchParams()
  if (runId) sp.set('runId', runId)
  const res = await fetch(`/api/qa/reports?${sp.toString()}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = (await res.json()) as { reports: FinalQaReportSummary[] }
  return data.reports
}

export async function generateQaReport(runId: string): Promise<FinalQaReportSummary> {
  const res = await fetch(`/api/qa/runs/${encodeURIComponent(runId)}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = (await res.json()) as { report: FinalQaReportSummary }
  return data.report
}

export function qaReportDownloadUrl(reportId: string, format: 'pdf' | 'html' | 'xlsx' | 'json'): string {
  return `/api/qa/reports/${encodeURIComponent(reportId)}/download?format=${format}`
}

export async function fetchComprehensiveQaSettings(): Promise<ComprehensiveQaSettings> {
  const res = await fetch('/api/qa/settings')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = (await res.json()) as { settings: ComprehensiveQaSettings }
  return data.settings
}

export async function saveComprehensiveQaSettings(
  settings: ComprehensiveQaSettings,
): Promise<{ ok: boolean; settings?: ComprehensiveQaSettings; error?: string }> {
  const res = await fetch('/api/qa/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  })
  return (await res.json()) as { ok: boolean; settings?: ComprehensiveQaSettings; error?: string }
}

export async function resetComprehensiveQaSettings(): Promise<ComprehensiveQaSettings> {
  const res = await fetch('/api/qa/settings/reset', { method: 'POST' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = (await res.json()) as { settings: ComprehensiveQaSettings }
  return data.settings
}

export type PlainEnglishTestStatus = 'passed' | 'failed' | 'could_not_check' | 'did_not_run'

export type PlainEnglishIssueType =
  | 'Setup problem'
  | 'Crash'
  | 'Button/Toggle'
  | 'Popup'
  | 'Dropdown'
  | 'Display'
  | 'Slow'
  | 'Other'

export interface PlainEnglishTestEntry {
  testIndex: number
  testId: string | null
  name: string
  status: PlainEnglishTestStatus
  reason?: string | null
}

export interface PlainEnglishIssue {
  id: string
  type: PlainEnglishIssueType
  isSetupProblem: boolean
  summary: string
  technicalError: string
  testName: string
  stepLabel: string | null
  page?: string | null
  screenshotRef?: string | null
}

export interface PlainEnglishRunReport {
  runId: string
  appName: string
  platform: string | null
  status: string
  startedAt: string | null
  endedAt: string | null
  pagesChecked?: string[]
  tests: PlainEnglishTestEntry[]
  issues: PlainEnglishIssue[]
}

export async function fetchPlainEnglishReports(limit = 100): Promise<PlainEnglishRunReport[]> {
  const res = await fetch(`/api/qa/plain-reports?limit=${encodeURIComponent(String(limit))}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = (await res.json()) as { reports?: PlainEnglishRunReport[] }
  return data.reports ?? []
}
