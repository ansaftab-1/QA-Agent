import type { IncomingMessage, ServerResponse } from 'node:http'
import type { IssueClassification } from '@vostride/agent-qa-runner'
import type { DashboardDatabase } from '../db/database.js'
import {
  CentralizedBugManager,
  type BugFilter,
  type BugPriority,
  type BugSeverity,
  type BugUpdateInput,
} from '../bugs/bug-manager.js'
import { readJsonBody } from '../server/body-parser.js'
import { exportReportToFormat, type ReportExportFormat } from './exporters.js'
import {
  QaReportStore,
  generateFinalQaReport,
  type FinalQaReport,
  type ReportTestCaseEntry,
} from './qa-report-generator.js'
import {
  LiveQaController,
  defaultComprehensiveSettingsPath,
} from './live-qa-controller.js'
import {
  buildPlainEnglishRunReport,
  listPlainEnglishRunReports,
} from './plain-english-report.js'
import type { ExecutionLifecycleStatus } from '@vostride/agent-qa-schema'

const controllersByDb = new WeakMap<DashboardDatabase, LiveQaController>()
function getLiveController(db: DashboardDatabase): LiveQaController {
  let ctrl = controllersByDb.get(db)
  if (!ctrl) {
    ctrl = new LiveQaController(db, defaultComprehensiveSettingsPath(db.dbPath))
    controllersByDb.set(db, ctrl)
  }
  return ctrl
}

const SAFE_ID_RE = /^[A-Za-z0-9_.-]+$/
const VALID_SEVERITIES = new Set<BugSeverity>(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'])
const VALID_PRIORITIES = new Set<BugPriority>(['P0', 'P1', 'P2', 'P3'])
const VALID_FORMATS = new Set<ReportExportFormat>(['pdf', 'html', 'xlsx', 'json'])

function sendJson(res: ServerResponse, data: unknown, status = 200): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

function isSafeId(value: string): boolean {
  return value.length > 0 && value.length <= 160 && SAFE_ID_RE.test(value) && !value.includes('..')
}

function buildReportFromRun(
  db: DashboardDatabase,
  bugManager: CentralizedBugManager,
  runId: string,
  completionStatusOverride?: FinalQaReport['executiveSummary']['completionStatus'],
): FinalQaReport | undefined {
  const run = db.getRun(runId)
  if (!run) return undefined

  const memberRows = db
    .getSqliteDatabase()
    .prepare(
      'SELECT test_id, test_index, name, outcome, duration_ms, failure_summary FROM run_members WHERE run_id = ? ORDER BY test_index ASC',
    )
    .all(runId) as Array<Record<string, unknown>>
  const testCases: ReportTestCaseEntry[] = memberRows.map((m) => {
    const idx = Number(m['test_index'] ?? 0)
    const failureSummary = m['failure_summary'] ? String(m['failure_summary']) : undefined
    return {
      testCaseId: m['test_id'] ? String(m['test_id']) : `test-${idx}`,
      name: m['name'] ? String(m['name']) : `Test ${idx + 1}`,
      status: (m['outcome'] ? String(m['outcome']) : 'untested') as ExecutionLifecycleStatus,
      durationMs: Number(m['duration_ms'] ?? 0),
      ...(failureSummary ? { error: failureSummary } : {}),
    }
  })

  const bugs = bugManager.listBugs({ runId })
  const completionStatus: FinalQaReport['executiveSummary']['completionStatus'] =
    completionStatusOverride ??
    (run.status === 'cancelled'
      ? 'manually-stopped'
      : run.status === 'timeout'
        ? 'timeout'
        : 'completed')

  return generateFinalQaReport({
    runId,
    appName: run.name,
    deviceInfo: run.platform ?? 'android',
    startedAt: run.startedAt ?? new Date().toISOString(),
    endedAt: run.endedAt ?? new Date().toISOString(),
    durationMs: run.duration ?? 0,
    verdict: run.status,
    completionStatus,
    testCases,
    bugs,
  })
}

/**
 * Handle `/api/qa/*` endpoints for centralized bugs, evidence, summaries, reports, and downloads.
 * Returns `true` when the request matched a `/api/qa/*` route.
 */
export async function handleQaReportRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  searchParams: URLSearchParams,
  db: DashboardDatabase,
): Promise<boolean> {
  if (!path.startsWith('/api/qa/')) return false

  const sqlite = db.getSqliteDatabase()
  const bugManager = new CentralizedBugManager(sqlite)
  const reportStore = new QaReportStore(sqlite)
  const liveCtrl = getLiveController(db)

  // Live QA status & SSE stream
  if (req.method === 'GET' && path === '/api/qa/live/status') {
    sendJson(res, { status: liveCtrl.getStatus() })
    return true
  }
  if (req.method === 'GET' && path === '/api/qa/live/stream') {
    liveCtrl.attachStream(res)
    return true
  }
  if (req.method === 'POST' && path === '/api/qa/live/start') {
    const body = (await readJsonBody(req).catch(() => ({}))) as { appName?: string }
    const out = liveCtrl.startComprehensive(body?.appName)
    sendJson(res, out, out.ok ? 200 : 409)
    return true
  }
  if (req.method === 'POST' && path === '/api/qa/live/pause') {
    const out = liveCtrl.pause()
    sendJson(res, out, out.ok ? 200 : 409)
    return true
  }
  if (req.method === 'POST' && (path === '/api/qa/live/resume' || path === '/api/qa/live/resume-interrupted')) {
    const out = liveCtrl.resume()
    sendJson(res, out, out.ok ? 200 : 409)
    return true
  }
  if (req.method === 'POST' && path === '/api/qa/live/stop') {
    const out = liveCtrl.stopAndFinalize()
    sendJson(res, out, 200)
    return true
  }
  if (req.method === 'POST' && (path === '/api/qa/live/retry-failed' || path === '/api/qa/live/run-remaining')) {
    const out = liveCtrl.resume()
    sendJson(res, out.ok ? out : { ok: true, status: liveCtrl.getStatus() }, 200)
    return true
  }

  // Comprehensive Android QA Settings
  if (req.method === 'GET' && path === '/api/qa/settings') {
    sendJson(res, { settings: liveCtrl.loadSettings() })
    return true
  }
  if (req.method === 'PUT' && path === '/api/qa/settings') {
    const body = await readJsonBody(req).catch(() => null)
    const saved = liveCtrl.saveSettings(body)
    sendJson(res, saved, saved.ok ? 200 : 400)
    return true
  }
  if (req.method === 'POST' && path === '/api/qa/settings/reset') {
    const settings = liveCtrl.resetSettings()
    sendJson(res, { ok: true, settings }, 200)
    return true
  }

  // 1. GET /api/qa/runs/:runId/summary
  const summaryMatch = /^\/api\/qa\/runs\/([^/]+)\/summary$/.exec(path)
  if (req.method === 'GET' && summaryMatch) {
    const runId = decodeURIComponent(summaryMatch[1] ?? '')
    if (!isSafeId(runId)) {
      sendJson(res, { error: 'invalid_run_id' }, 400)
      return true
    }
    const existing = reportStore.getLatestForRun(runId)
    const report = existing ?? buildReportFromRun(db, bugManager, runId)
    if (!report) {
      sendJson(res, { error: 'run_not_found' }, 404)
      return true
    }
    sendJson(res, { summary: report })
    return true
  }

  // 2. POST /api/qa/runs/:runId/reports
  const genMatch = /^\/api\/qa\/runs\/([^/]+)\/reports$/.exec(path)
  if (req.method === 'POST' && genMatch) {
    const runId = decodeURIComponent(genMatch[1] ?? '')
    if (!isSafeId(runId)) {
      sendJson(res, { error: 'invalid_run_id' }, 400)
      return true
    }
    const body = (await readJsonBody(req).catch(() => ({}))) as {
      completionStatus?: FinalQaReport['executiveSummary']['completionStatus']
    }
    const report = buildReportFromRun(db, bugManager, runId, body?.completionStatus)
    if (!report) {
      sendJson(res, { error: 'run_not_found' }, 404)
      return true
    }
    reportStore.save(report)
    sendJson(res, { report }, 201)
    return true
  }

  // 3. GET /api/qa/issues
  if (req.method === 'GET' && path === '/api/qa/issues') {
    const sev = searchParams.get('severity') ?? undefined
    const prio = searchParams.get('priority') ?? undefined
    const filter: BugFilter = {
      ...(searchParams.get('runId') ? { runId: searchParams.get('runId')! } : {}),
      ...(sev && VALID_SEVERITIES.has(sev as BugSeverity) ? { severity: sev as BugSeverity } : {}),
      ...(prio && VALID_PRIORITIES.has(prio as BugPriority) ? { priority: prio as BugPriority } : {}),
      ...(searchParams.get('classification')
        ? { classification: searchParams.get('classification') as IssueClassification }
        : {}),
      ...(searchParams.get('category') ? { category: searchParams.get('category')! } : {}),
      ...(searchParams.get('search') ? { search: searchParams.get('search')! } : {}),
    }
    const issues = bugManager.listBugs(filter)
    sendJson(res, { issues })
    return true
  }

  // 4. GET /api/qa/issues/:bugId/evidence
  const evidenceMatch = /^\/api\/qa\/issues\/([^/]+)\/evidence$/.exec(path)
  if (req.method === 'GET' && evidenceMatch) {
    const bugId = decodeURIComponent(evidenceMatch[1] ?? '')
    if (!isSafeId(bugId)) {
      sendJson(res, { error: 'invalid_bug_id' }, 400)
      return true
    }
    const bug = bugManager.getBug(bugId)
    if (!bug) {
      sendJson(res, { error: 'issue_not_found' }, 404)
      return true
    }
    const occurrences = bugManager.getOccurrences(bugId)
    sendJson(res, {
      bugId: bug.bugId,
      screenshotBefore: bug.screenshotBefore,
      screenshotAfter: bug.screenshotAfter,
      screenRecording: bug.screenRecording,
      androidLogcat: bug.androidLogcat,
      stackTrace: bug.stackTrace,
      supportingEvidence: bug.supportingEvidence,
      occurrences,
    })
    return true
  }

  // 5. GET & PATCH /api/qa/issues/:bugId
  const issueMatch = /^\/api\/qa\/issues\/([^/]+)$/.exec(path)
  if (issueMatch) {
    const bugId = decodeURIComponent(issueMatch[1] ?? '')
    if (!isSafeId(bugId)) {
      sendJson(res, { error: 'invalid_bug_id' }, 400)
      return true
    }
    if (req.method === 'GET') {
      const bug = bugManager.getBug(bugId)
      if (!bug) {
        sendJson(res, { error: 'issue_not_found' }, 404)
        return true
      }
      sendJson(res, { issue: bug, occurrences: bugManager.getOccurrences(bugId) })
      return true
    }
    if (req.method === 'PATCH') {
      const body = (await readJsonBody(req).catch(() => ({}))) as BugUpdateInput
      if (body.severity && !VALID_SEVERITIES.has(body.severity)) {
        sendJson(res, { error: 'invalid_severity' }, 400)
        return true
      }
      if (body.priority && !VALID_PRIORITIES.has(body.priority)) {
        sendJson(res, { error: 'invalid_priority' }, 400)
        return true
      }
      const updated = bugManager.updateBug(bugId, body)
      if (!updated) {
        sendJson(res, { error: 'issue_not_found' }, 404)
        return true
      }
      sendJson(res, { issue: updated })
      return true
    }
  }

  // 6. GET /api/qa/reports
  if (req.method === 'GET' && path === '/api/qa/reports') {
    const runId = searchParams.get('runId') ?? undefined
    const reports = reportStore.list(runId)
    sendJson(res, { reports })
    return true
  }

  // 6b. GET /api/qa/plain-reports & GET /api/qa/plain-reports/:runId
  if (req.method === 'GET' && path === '/api/qa/plain-reports') {
    const limitParam = searchParams.get('limit')
    const parsedLimit = limitParam ? Number(limitParam) : 50
    const limit = Number.isFinite(parsedLimit) ? parsedLimit : 50
    sendJson(res, { reports: listPlainEnglishRunReports(db, limit) })
    return true
  }

  const plainReportMatch = /^\/api\/qa\/plain-reports\/([^/]+)$/.exec(path)
  if (req.method === 'GET' && plainReportMatch) {
    const runId = decodeURIComponent(plainReportMatch[1] ?? '')
    if (!isSafeId(runId)) {
      sendJson(res, { error: 'invalid_run_id' }, 400)
      return true
    }
    const report = buildPlainEnglishRunReport(db, runId)
    if (!report) {
      sendJson(res, { error: 'run_not_found' }, 404)
      return true
    }
    sendJson(res, { report })
    return true
  }

  // 7. GET /api/qa/reports/:reportId/download?format=pdf|html|xlsx|json
  const downloadMatch = /^\/api\/qa\/reports\/([^/]+)\/download$/.exec(path)
  if (req.method === 'GET' && downloadMatch) {
    const reportId = decodeURIComponent(downloadMatch[1] ?? '')
    if (!isSafeId(reportId)) {
      sendJson(res, { error: 'invalid_report_id' }, 400)
      return true
    }
    const format = (searchParams.get('format') ?? 'json').toLowerCase() as ReportExportFormat
    if (!VALID_FORMATS.has(format)) {
      sendJson(res, { error: 'invalid_format' }, 400)
      return true
    }
    const report = reportStore.get(reportId)
    if (!report) {
      sendJson(res, { error: 'report_not_found' }, 404)
      return true
    }
    const exported = exportReportToFormat(report, format)
    const safeFileName = `qa-report-${report.reportId}.${exported.extension}`
    res.writeHead(200, {
      'Content-Type': exported.contentType,
      'Content-Disposition': `attachment; filename="${safeFileName}"`,
      'Content-Length': String(exported.data.length),
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(exported.data)
    return true
  }

  return false
}
