import type { DashboardDatabase } from '../db/database.js'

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
  readonly testIndex: number
  readonly testId: string | null
  readonly name: string
  readonly status: PlainEnglishTestStatus
  readonly reason?: string | null
}

export interface PlainEnglishIssue {
  readonly id: string
  readonly type: PlainEnglishIssueType
  readonly isSetupProblem: boolean
  readonly summary: string
  readonly technicalError: string
  readonly testName: string
  readonly stepLabel: string | null
  readonly page?: string | null
  readonly screenshotRef?: string | null
}

export interface PlainEnglishRunReport {
  readonly runId: string
  readonly appName: string
  readonly platform: string | null
  readonly status: string
  readonly startedAt: string | null
  readonly endedAt: string | null
  readonly pagesChecked: string[]
  readonly tests: PlainEnglishTestEntry[]
  readonly issues: PlainEnglishIssue[]
}

export interface ClassifyPlainEnglishIssueInput {
  rawError: string
  stepText?: string | null
  testName: string
  hasInfrastructureError?: boolean
}

export interface ClassifiedPlainEnglishIssue {
  type: PlainEnglishIssueType
  isSetupProblem: boolean
  summary: string
  technicalError: string
}

function stripTechnicalNoise(raw: string): string {
  let text = raw
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .trim()

  text = text
    .replace(/^environment:\s*observed\s*\(test outcome\):\s*"[^"]*"\s*[—-]\s*/i, '')
    .replace(/^environment:\s*remote refused:\s*/i, '')
    .replace(/^Step \d+\/\d+\s*"[\s\S]*?"\s*failed:\s*/i, '')
    .replace(
      /^(?:Planner signaled step failure|Step declared infeasible|Step failed|Verification failed|Framework error|Fatal exception|Uncaught Error|AssertionError|TypeError|Error):\s*/i,
      '',
    )
    .replace(/^The active predicate is not fully established:\s*/i, '')
    .trim()

  const claimMatch = /^Claim "[\s\S]*?" judged false:\s*([\s\S]*?)(?:\s+[—-]\s*re-observe the screen|$)/i.exec(text)
  if (claimMatch?.[1]) {
    text = claimMatch[1].trim()
  }

  text = text
    .split(/\s+Call log:|\r?\n|\s+[—-]\s*(?:Unverified|Not met|Inconclusive|no failure history is recorded)|\s+Agent reasoning:|\s+Attempted action:/i)[0]
    .replace(/\s*analysis running\s*[—-]\s*this may upgrade[\s\S]*$/i, '')
    .replace(/\s*deterministic fallback\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()

  return text
}

function ensureShortSentence(text: string, maxLength = 120): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return ''
  const firstSentence = (normalized.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/)?.[0] ?? normalized).trim()
  let out = firstSentence.length <= maxLength ? firstSentence : `${firstSentence.slice(0, maxLength - 1).trimEnd()}…`
  out = out.replace(/^[a-z]/, (c) => c.toUpperCase())
  if (!/[.!?…]$/.test(out)) out = `${out}.`
  return out
}

function isCouldNotCheckText(text: string): boolean {
  return /^(?:could not check|blocked by failed prerequisite)/i.test(text.trim())
}

function isSetupProblemText(combinedLower: string): boolean {
  return (
    combinedLower.includes('no android device') ||
    combinedLower.includes('runs no android device') ||
    combinedLower.includes('names no model') ||
    combinedLower.includes('remote refused') ||
    combinedLower.includes('econnrefused') ||
    combinedLower.includes('session not created') ||
    combinedLower.includes('connection refused') ||
    combinedLower.includes('no connected device') ||
    combinedLower.includes('no emulator') ||
    combinedLower.includes('no browser') ||
    combinedLower.includes('unauthorized') ||
    combinedLower.includes('401') ||
    combinedLower.includes('429') ||
    combinedLower.includes('token expired') ||
    combinedLower.includes('invalid api key')
  )
}

function parseJsonObject(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return raw as Record<string, unknown>
  }
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function extractInfrastructureError(raw: unknown): string | null {
  const obj = parseJsonObject(raw)
  if (!obj) return null
  for (const key of ['message', 'detail', 'error', 'reason'] as const) {
    const value = obj[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

function splitMultiBugLines(rawError: string): Array<{ page?: string; error: string }> {
  const lines = rawError
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const parsed: Array<{ page?: string; error: string }> = []
  for (const line of lines) {
    const match = /^Bug \d+\s*\[([^\]]+)\]:\s*(.+)$/i.exec(line)
    if (match?.[1] && match[2]) {
      parsed.push({ page: match[1].trim(), error: match[2].trim() })
    }
  }
  return parsed.length > 0 ? parsed : [{ error: rawError.trim() }]
}

/**
 * Classify a real recorded failure into one plain-English issue type and one short
 * non-technical sentence while preserving the original technical error verbatim.
 */
export function classifyPlainEnglishIssue(
  params: ClassifyPlainEnglishIssueInput,
): ClassifiedPlainEnglishIssue {
  const technicalError = params.rawError.trim()
  const cleanedError = stripTechnicalNoise(technicalError)
  const stepText = params.stepText?.trim() || null
  const errorLower = `${technicalError} ${cleanedError}`.toLowerCase()
  const combinedLower = `${stepText ?? ''} ${errorLower}`.toLowerCase()

  // 1. Setup problem
  if (params.hasInfrastructureError || isSetupProblemText(errorLower)) {
    let sentence: string
    if (
      errorLower.includes('no android device') ||
      errorLower.includes('runs no android device') ||
      errorLower.includes('names no model') ||
      errorLower.includes('no connected device') ||
      errorLower.includes('no emulator')
    ) {
      sentence = 'No Android device or emulator was running when the test tried to start.'
    } else if (errorLower.includes('no browser')) {
      sentence = 'No browser was available when the test tried to start.'
    } else if (
      errorLower.includes('unauthorized') ||
      errorLower.includes('401') ||
      errorLower.includes('429') ||
      errorLower.includes('token expired') ||
      errorLower.includes('invalid api key')
    ) {
      sentence = 'The AI model sign-in or usage limit stopped the test from running.'
    } else if (
      errorLower.includes('econnrefused') ||
      errorLower.includes('remote refused') ||
      errorLower.includes('session not created') ||
      errorLower.includes('connection refused')
    ) {
      sentence = 'Could not connect to the test device or browser to start the test.'
    } else {
      sentence = cleanedError
        ? ensureShortSentence(cleanedError)
        : 'The test could not start because of a setup problem.'
    }
    return {
      type: 'Setup problem',
      isSetupProblem: true,
      summary: `Setup problem: ${sentence}`,
      technicalError,
    }
  }

  // 2. Crash
  if (
    /crash|anr|not responding|frozen|fatal exception|process died|app closed unexpectedly|target closed|page closed/i.test(
      errorLower,
    )
  ) {
    const sentence = cleanedError
      ? ensureShortSentence(cleanedError)
      : 'The app crashed or stopped responding.'
    return {
      type: 'Crash',
      isSetupProblem: false,
      summary: `Crash: ${sentence}`,
      technicalError,
    }
  }

  // 3. Dropdown
  if (/dropdown|select option|combobox|picker|did not find some options|menu option/i.test(combinedLower)) {
    const sentence = cleanedError
      ? ensureShortSentence(cleanedError)
      : stepText
        ? `Could not complete dropdown step "${stepText}".`
        : 'The dropdown option could not be selected.'
    return {
      type: 'Dropdown',
      isSetupProblem: false,
      summary: `Dropdown: ${sentence}`,
      technicalError,
    }
  }

  // 4. Popup
  if (/popup|dialog|modal|alert|permission prompt|overlay|intercepts pointer events/i.test(combinedLower)) {
    const sentence = errorLower.includes('intercepts pointer events')
      ? 'A popup or overlay blocked the tap.'
      : cleanedError
        ? ensureShortSentence(cleanedError)
        : 'An unexpected popup blocked the step.'
    return {
      type: 'Popup',
      isSetupProblem: false,
      summary: `Popup: ${sentence}`,
      technicalError,
    }
  }

  // 5. Button/Toggle
  if (/\b(?:toggle|switch|dark mode|light mode|checkbox|radio|button|tap|click|press|turn on|turn off)\b/i.test(combinedLower)) {
    const sentence = cleanedError
      ? ensureShortSentence(cleanedError)
      : stepText
        ? `Step "${stepText}" did not work when tapped.`
        : 'The button or toggle did not respond as expected.'
    return {
      type: 'Button/Toggle',
      isSetupProblem: false,
      summary: `Button/Toggle: ${sentence}`,
      technicalError,
    }
  }

  // 6. Display
  if (/blank screen|overlap|clipping|truncated|alignment|not visible|missing text|layout|render|display|not shown|did not appear|theme|color/i.test(combinedLower)) {
    const sentence = cleanedError
      ? ensureShortSentence(cleanedError)
      : 'The screen did not display as expected.'
    return {
      type: 'Display',
      isSetupProblem: false,
      summary: `Display: ${sentence}`,
      technicalError,
    }
  }

  // 7. Slow
  if (/timeout|timed out|too long|infinite loading|still loading|spinner|\bslow\b|latency|stuck on page/i.test(combinedLower)) {
    const sentence = cleanedError
      ? ensureShortSentence(cleanedError)
      : 'The app took too long to respond.'
    return {
      type: 'Slow',
      isSetupProblem: false,
      summary: `Slow: ${sentence}`,
      technicalError,
    }
  }

  // 8. Other
  const fallback = cleanedError
    ? ensureShortSentence(cleanedError)
    : stepText
      ? `Step "${stepText}" did not finish as expected.`
      : `Test "${params.testName}" failed.`
  return {
    type: 'Other',
    isSetupProblem: false,
    summary: `Other: ${fallback}`,
    technicalError,
  }
}

function readAppName(run: Record<string, unknown>): string {
  const attrs = parseJsonObject(run['attributes'])
  const meta = parseJsonObject(run['metadata'])
  for (const candidate of [
    attrs?.['targetName'],
    meta?.['targetName'],
    attrs?.['target'],
    meta?.['target'],
    run['name'],
  ]) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim()
    }
  }
  return 'Unknown app'
}

function mapMemberOutcome(
  outcome: string | null,
  hasSteps: boolean,
  hasInfraOrSetupError: boolean,
  blockedReason: string | null,
): { status: PlainEnglishTestStatus; reason?: string } {
  if (outcome === 'blocked' || blockedReason) {
    return {
      status: 'could_not_check',
      ...(blockedReason ? { reason: blockedReason } : { reason: 'Prerequisite check failed.' }),
    }
  }
  if (outcome === 'passed' || outcome === 'healed') return { status: 'passed' }
  if (
    outcome === null ||
    outcome === 'pending' ||
    outcome === 'skipped' ||
    outcome === 'untested' ||
    outcome === 'cancelled'
  ) {
    return { status: 'did_not_run' }
  }
  if (!hasSteps && hasInfraOrSetupError) return { status: 'did_not_run' }
  return { status: 'failed' }
}

/**
 * Build a plain-English report for one recorded run using only real stored rows.
 * Never invents bugs or pages; lists identical bugs only once.
 */
export function buildPlainEnglishRunReport(
  db: DashboardDatabase,
  runId: string,
): PlainEnglishRunReport | null {
  const sqlite = db.getSqliteDatabase()
  const run = sqlite
    .prepare(
      'SELECT id, name, status, platform, attributes, metadata, started_at, ended_at, failure_summary, error_log FROM runs WHERE id = ?',
    )
    .get(runId) as Record<string, unknown> | undefined
  if (!run) return null

  const memberRows = sqlite
    .prepare(
      'SELECT test_index, test_id, name, outcome, failure_summary, infrastructure_json FROM run_members WHERE run_id = ? ORDER BY test_index ASC',
    )
    .all(runId) as Array<Record<string, unknown>>

  const allStepRows = sqlite
    .prepare(
      'SELECT test_index, attempt, step_index, step_text, status, error, evidence_json FROM run_steps WHERE run_id = ? ORDER BY test_index ASC, attempt ASC, step_index ASC',
    )
    .all(runId) as Array<Record<string, unknown>>

  // Keep only the latest recorded attempt per test_index.
  const latestAttemptByTest = new Map<number, number>()
  const stepCountByTest = new Map<number, number>()
  for (const row of allStepRows) {
    const testIndex = Number(row['test_index'] ?? 0)
    const attempt = Number(row['attempt'] ?? 0)
    const prev = latestAttemptByTest.get(testIndex)
    if (prev === undefined || attempt > prev) {
      latestAttemptByTest.set(testIndex, attempt)
    }
  }
  const latestSteps = allStepRows.filter((row) => {
    const testIndex = Number(row['test_index'] ?? 0)
    const attempt = Number(row['attempt'] ?? 0)
    return attempt === latestAttemptByTest.get(testIndex)
  })
  for (const row of latestSteps) {
    const testIndex = Number(row['test_index'] ?? 0)
    stepCountByTest.set(testIndex, (stepCountByTest.get(testIndex) ?? 0) + 1)
  }

  let bugRows: Array<Record<string, unknown>> = []
  try {
    bugRows = sqlite
      .prepare('SELECT bug_id, title, feature_name, screen_name, screenshot_after, actual_result, bug_category, issue_classification FROM qa_bugs WHERE run_id = ? ORDER BY timestamp ASC')
      .all(runId) as Array<Record<string, unknown>>
  } catch {
    bugRows = []
  }

  // Collect real visited pages from recorded step evidence and bug rows (never invented).
  const pagesSet = new Set<string>()
  const addPage = (candidate: unknown) => {
    if (typeof candidate !== 'string') return
    const trimmed = candidate.trim()
    if (!trimmed || /^step \d+:/i.test(trimmed) || trimmed.toLowerCase() === 'unknown page') return
    pagesSet.add(trimmed)
  }
  for (const step of latestSteps) {
    const ev = parseJsonObject(step['evidence_json'])
    if (ev && Array.isArray(ev['subActions'])) {
      for (const sub of ev['subActions']) {
        if (typeof sub === 'object' && sub !== null) {
          const s = sub as Record<string, unknown>
          const before = parseJsonObject(s['stateBefore'])
          const after = parseJsonObject(s['stateAfter'])
          addPage(before?.['url'])
          addPage(after?.['url'])
        }
      }
    }
  }
  for (const bug of bugRows) {
    addPage(bug['screen_name'])
  }

  const memberNameByIndex = new Map<number, string>()
  for (const m of memberRows) {
    const idx = Number(m['test_index'] ?? 0)
    const name = typeof m['name'] === 'string' && m['name'].trim() ? m['name'].trim() : String(run['name'] ?? `Test ${idx + 1}`)
    memberNameByIndex.set(idx, name)
  }

  const issues: PlainEnglishIssue[] = []
  const seenIssueKeys = new Set<string>()
  const testsWithStepIssues = new Set<number>()
  const blockedReasonByTest = new Map<number, string>()

  const pushIssue = (params: {
    id: string
    rawError: string
    stepText?: string | null
    stepLabel?: string | null
    page?: string | null
    screenshotRef?: string | null
    testName: string
    hasInfrastructureError?: boolean
  }) => {
    const trimmed = params.rawError.trim()
    if (!trimmed || isCouldNotCheckText(trimmed)) return

    const classified = classifyPlainEnglishIssue({
      rawError: trimmed,
      stepText: params.stepText,
      testName: params.testName,
      hasInfrastructureError: params.hasInfrastructureError,
    })

    // Rule: list the same bug only once (deduplicate by normalized type + summary).
    const dedupeKey = `${classified.type.toLowerCase()}::${classified.summary.toLowerCase()}`
    if (seenIssueKeys.has(dedupeKey)) return
    seenIssueKeys.add(dedupeKey)

    if (params.page) addPage(params.page)

    issues.push({
      id: params.id,
      type: classified.type,
      isSetupProblem: classified.isSetupProblem,
      summary: classified.summary,
      technicalError: classified.technicalError,
      testName: params.testName,
      stepLabel: params.stepLabel ?? null,
      ...(params.page ? { page: params.page } : {}),
      ...(params.screenshotRef ? { screenshotRef: params.screenshotRef } : {}),
    })
  }

  // 1. Every failed step in the latest attempt (supports multi-bug lines)
  for (const step of latestSteps) {
    const status = typeof step['status'] === 'string' ? step['status'] : ''
    const rawError = typeof step['error'] === 'string' ? step['error'].trim() : ''
    const testIndex = Number(step['test_index'] ?? 0)
    const stepIndex = Number(step['step_index'] ?? 0)

    if (status === 'blocked' || (rawError && isCouldNotCheckText(rawError))) {
      blockedReasonByTest.set(testIndex, rawError || 'Prerequisite check failed.')
      continue
    }
    if (status !== 'failed' && !rawError) continue

    const stepText = typeof step['step_text'] === 'string' && step['step_text'].trim() ? step['step_text'].trim() : null
    const stepLabel = stepText ? `Step ${stepIndex + 1}: ${stepText}` : `Step ${stepIndex + 1}`
    const testName = memberNameByIndex.get(testIndex) ?? String(run['name'] ?? `Test ${testIndex + 1}`)

    // Extract screenshot ref if saved inside step evidence
    let screenshotRef: string | null = null
    const ev = parseJsonObject(step['evidence_json'])
    if (ev && Array.isArray(ev['subActions'])) {
      for (let i = ev['subActions'].length - 1; i >= 0; i -= 1) {
        const sub = parseJsonObject(ev['subActions'][i])
        const ref = sub?.['decisionScreenshotRef']
        if (typeof ref === 'string' && ref.trim()) {
          screenshotRef = ref.trim()
          break
        }
        const refObj = parseJsonObject(ref)
        if (typeof refObj?.['id'] === 'string' && refObj['id'].trim()) {
          screenshotRef = refObj['id'].trim()
          break
        }
      }
    }

    testsWithStepIssues.add(testIndex)
    const entries = splitMultiBugLines(rawError || `Step ${stepIndex + 1} failed`)
    entries.forEach((entry, entryIdx) => {
      pushIssue({
        id: `${runId}:step:${testIndex}:${stepIndex}:${entryIdx}`,
        rawError: entry.error,
        stepText,
        stepLabel,
        page: entry.page ?? null,
        screenshotRef,
        testName,
      })
    })
  }

  // 2. Any qa_bugs rows recorded for this run (deduplicated against step issues)
  for (const bug of bugRows) {
    const actual = typeof bug['actual_result'] === 'string' ? bug['actual_result'].trim() : ''
    if (!actual) continue
    const issueClass = String(bug['issue_classification'] ?? '')
    const bugId = String(bug['bug_id'] ?? `${runId}:bug:${issues.length}`)
    const testName = typeof bug['feature_name'] === 'string' && bug['feature_name'].trim()
      ? bug['feature_name'].trim()
      : String(run['name'] ?? 'Test')
    const screenName = typeof bug['screen_name'] === 'string' && bug['screen_name'].trim()
      ? bug['screen_name'].trim()
      : null
    const screenshotRef = typeof bug['screenshot_after'] === 'string' && bug['screenshot_after'].trim()
      ? bug['screenshot_after'].trim()
      : null
    pushIssue({
      id: bugId,
      rawError: actual,
      stepText: screenName,
      stepLabel: screenName,
      page: screenName && !/^step \d+:/i.test(screenName) ? screenName : null,
      screenshotRef,
      testName,
      hasInfrastructureError:
        issueClass === 'environment-failure' ||
        issueClass === 'configuration-failure' ||
        issueClass === 'ai-model-failure',
    })
  }

  // 3. Member-level failures that had no failed step rows
  for (const member of memberRows) {
    const testIndex = Number(member['test_index'] ?? 0)
    if (testsWithStepIssues.has(testIndex)) continue
    const outcome = typeof member['outcome'] === 'string' ? member['outcome'] : null
    const infraError = extractInfrastructureError(member['infrastructure_json'])
    const failureSummary = typeof member['failure_summary'] === 'string' ? member['failure_summary'].trim() : ''
    if (outcome === 'blocked' || (failureSummary && isCouldNotCheckText(failureSummary))) {
      blockedReasonByTest.set(testIndex, failureSummary || 'Prerequisite check failed.')
      continue
    }
    if (outcome !== 'failed' && outcome !== 'timeout') continue
    const rawError = infraError || failureSummary
    if (!rawError) continue
    pushIssue({
      id: `${runId}:member:${testIndex}`,
      rawError,
      testName: memberNameByIndex.get(testIndex) ?? String(run['name'] ?? `Test ${testIndex + 1}`),
      hasInfrastructureError: Boolean(infraError),
    })
  }

  // 4. Run-level fallback only if run failed/timed out and no detailed issues were recorded
  const rawRunStatus = String(run['status'] ?? 'pending')
  if (issues.length === 0 && (rawRunStatus === 'failed' || rawRunStatus === 'timeout')) {
    const runError =
      (typeof run['failure_summary'] === 'string' && run['failure_summary'].trim()) ||
      (typeof run['error_log'] === 'string' && run['error_log'].trim()) ||
      ''
    if (runError) {
      pushIssue({
        id: `${runId}:run`,
        rawError: runError,
        testName: String(run['name'] ?? 'Test'),
      })
    }
  }

  const runLevelError =
    (typeof run['failure_summary'] === 'string' ? run['failure_summary'] : '') +
    ' ' +
    (typeof run['error_log'] === 'string' ? run['error_log'] : '')
  const runIsSetupBlocked = isSetupProblemText(runLevelError.toLowerCase())

  const tests: PlainEnglishTestEntry[] =
    memberRows.length > 0
      ? memberRows.map((member) => {
          const testIndex = Number(member['test_index'] ?? 0)
          const outcome = typeof member['outcome'] === 'string' ? member['outcome'] : null
          const infraError = extractInfrastructureError(member['infrastructure_json'])
          const memberSummary = typeof member['failure_summary'] === 'string' ? member['failure_summary'] : ''
          const hasInfraOrSetup =
            Boolean(infraError) ||
            isSetupProblemText(memberSummary.toLowerCase()) ||
            runIsSetupBlocked
          const mapped = mapMemberOutcome(
            outcome,
            (stepCountByTest.get(testIndex) ?? 0) > 0,
            hasInfraOrSetup,
            blockedReasonByTest.get(testIndex) ?? null,
          )
          return {
            testIndex,
            testId: typeof member['test_id'] === 'string' ? member['test_id'] : null,
            name: memberNameByIndex.get(testIndex) ?? `Test ${testIndex + 1}`,
            status: mapped.status,
            ...(mapped.reason ? { reason: mapped.reason } : {}),
          }
        })
      : (() => {
          const mapped = mapMemberOutcome(
            rawRunStatus,
            latestSteps.length > 0,
            runIsSetupBlocked,
            blockedReasonByTest.get(0) ?? null,
          )
          return [
            {
              testIndex: 0,
              testId: null,
              name: String(run['name'] ?? 'Test'),
              status: mapped.status,
              ...(mapped.reason ? { reason: mapped.reason } : {}),
            },
          ]
        })()

  // Rule 8: If any real bug was found, the final report status is always failed.
  const finalStatus =
    issues.some((i) => !i.isSetupProblem) && rawRunStatus === 'passed'
      ? 'failed'
      : rawRunStatus

  return {
    runId,
    appName: readAppName(run),
    platform: typeof run['platform'] === 'string' ? run['platform'] : null,
    status: finalStatus,
    startedAt: typeof run['started_at'] === 'string' ? run['started_at'] : null,
    endedAt: typeof run['ended_at'] === 'string' ? run['ended_at'] : null,
    pagesChecked: Array.from(pagesSet),
    tests,
    issues,
  }
}

export function listPlainEnglishRunReports(
  db: DashboardDatabase,
  limit = 50,
): PlainEnglishRunReport[] {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
  const rows = db
    .getSqliteDatabase()
    .prepare('SELECT id FROM runs ORDER BY created_at DESC LIMIT ?')
    .all(safeLimit) as Array<{ id?: unknown }>
  const reports: PlainEnglishRunReport[] = []
  for (const row of rows) {
    if (typeof row.id !== 'string' || !row.id) continue
    const report = buildPlainEnglishRunReport(db, row.id)
    if (report) reports.push(report)
  }
  return reports
}
