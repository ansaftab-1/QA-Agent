import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import type { RunEventEnvelope } from '@vostride/agent-qa-schema'

import { DashboardDatabase } from '../db/database.js'
import { createDashboardRunIngest } from '../reporter/dashboard-subscriber.js'
import {
  buildPlainEnglishRunReport,
  classifyPlainEnglishIssue,
  listPlainEnglishRunReports,
} from '../reports/plain-english-report.js'
import { handleQaReportRoutes } from '../reports/report-routes.js'
import { CentralizedBugManager } from '../bugs/bug-manager.js'

function mockRes() {
  let statusCode = 200
  let body = ''
  const res = {
    writeHead(code: number) {
      statusCode = code
      return res
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        body = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk
      }
    },
  } as unknown as ServerResponse
  return { res, statusCode: () => statusCode, json: () => JSON.parse(body) as unknown }
}

function envelope(runId: string, type: RunEventEnvelope['type'], payload: unknown): RunEventEnvelope {
  return {
    schemaVersion: 1,
    runId,
    seq: 1,
    ts: '2026-12-28T09:00:00.000Z',
    type,
    payload,
  } as unknown as RunEventEnvelope
}

describe('Plain-English per-run QA report data', () => {
  it('saves every failed step separately in qa_bugs and builds accurate plain-English report', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-qa-plain-report-'))
    let db: DashboardDatabase | undefined
    try {
      db = new DashboardDatabase({ dbPath: join(dir, 'runs.db') })
      const runId = 'r_multi_issue_1'
      const ingest = createDashboardRunIngest({
        db,
        runId,
        targetName: 'ShopApp',
        platform: 'android',
        members: [
          { testId: 't_1', name: 'Launch App', filePath: 'tests/launch.yaml' },
          { testId: 't_2', name: 'Settings & Popups', filePath: 'tests/settings.yaml' },
          { testId: 't_3', name: 'Checkout', filePath: 'tests/checkout.yaml' },
        ],
      })

      ingest.handler(envelope(runId, 'runStarted', {}))

      // Test 0: passed
      ingest.handler(envelope(runId, 'testStarted', { testIndex: 0, testId: 't_1', name: 'Launch App' }))
      ingest.handler(envelope(runId, 'testFinished', { testIndex: 0, testId: 't_1', name: 'Launch App', outcome: 'passed', durationMs: 1200 }))

      // Test 1: failed with 2 distinct failed steps
      ingest.handler(envelope(runId, 'testStarted', { testIndex: 1, testId: 't_2', name: 'Settings & Popups' }))
      ingest.handler(envelope(runId, 'stepStarted', { testIndex: 1, stepIndex: 0, stepText: 'Turn on Dark mode toggle' }))
      ingest.handler(envelope(runId, 'stepFinalized', {
        testIndex: 1,
        stepIndex: 0,
        status: 'failed',
        error: 'Dark mode does not turn on when tapped.',
        cacheStatus: 'miss',
        verifierVerdict: 'failed',
        selfHealOccurred: false,
        briefDigest: 'd1',
      }))
      ingest.handler(envelope(runId, 'stepStarted', { testIndex: 1, stepIndex: 1, stepText: 'Close promo popup' }))
      ingest.handler(envelope(runId, 'stepFinalized', {
        testIndex: 1,
        stepIndex: 1,
        status: 'failed',
        error: 'Popup dialog intercepts pointer events on the close button.',
        cacheStatus: 'miss',
        verifierVerdict: 'failed',
        selfHealOccurred: false,
        briefDigest: 'd2',
      }))
      ingest.handler(envelope(runId, 'testFinished', {
        testIndex: 1,
        testId: 't_2',
        name: 'Settings & Popups',
        outcome: 'failed',
        durationMs: 4200,
        failureSummary: '2 steps failed',
      }))

      // Test 2: did not run (skipped)
      ingest.handler(envelope(runId, 'testFinished', {
        testIndex: 2,
        testId: 't_3',
        name: 'Checkout',
        outcome: 'skipped',
        durationMs: 0,
      }))
      ingest.handler(envelope(runId, 'runFinished', { aggregateVerdict: 'failed' }))

      // Verify both issues were saved separately in qa_bugs
      const savedBugs = new CentralizedBugManager(db.getSqliteDatabase()).listBugs({ runId })
      expect(savedBugs).toHaveLength(2)

    const report = buildPlainEnglishRunReport(db, runId)
    expect(report).not.toBeNull()
    expect(report!.appName).toBe('ShopApp')
    expect(report!.tests).toEqual([
      { testIndex: 0, testId: 't_1', name: 'Launch App', status: 'passed' },
      { testIndex: 1, testId: 't_2', name: 'Settings & Popups', status: 'failed' },
      { testIndex: 2, testId: 't_3', name: 'Checkout', status: 'did_not_run' },
    ])
    expect(report!.issues).toHaveLength(2)
    expect(report!.issues[0]?.type).toBe('Button/Toggle')
    expect(report!.issues[0]?.summary).toBe('Button/Toggle: Dark mode does not turn on when tapped.')
    expect(report!.issues[0]?.technicalError).toBe('Dark mode does not turn on when tapped.')
    expect(report!.issues[1]?.type).toBe('Popup')
    expect(report!.issues[1]?.technicalError).toBe('Popup dialog intercepts pointer events on the close button.')
  } finally {
    try { db?.close() } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true })
  }
})

  it('parses multi-bug step lines, records pagesChecked, deduplicates identical bugs, marks could_not_check, and forces failed status', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-qa-plain-dedupe-'))
    let db: DashboardDatabase | undefined
    try {
      db = new DashboardDatabase({ dbPath: join(dir, 'runs.db') })
      const runId = 'r_multi_bug_dedupe'
      const ingest = createDashboardRunIngest({
        db,
        runId,
        targetName: 'WholeApp',
        platform: 'web',
        members: [
          { testId: 't_check', name: 'Whole App Check', filePath: 'tests/whole.yaml' },
          { testId: 't_dep', name: 'Order History', filePath: 'tests/orders.yaml' },
        ],
      })
      ingest.handler(envelope(runId, 'runStarted', {}))
      ingest.handler(envelope(runId, 'testStarted', { testIndex: 0, testId: 't_check', name: 'Whole App Check' }))
      ingest.handler(envelope(runId, 'stepStarted', { testIndex: 0, stepIndex: 0, stepText: 'Check all buttons' }))
      ingest.handler(envelope(runId, 'stepFinalized', {
        testIndex: 0,
        stepIndex: 0,
        status: 'failed',
        error: [
          'Bug 1 [https://app.test/settings]: Dark mode toggle does not turn on.',
          'Bug 2 [https://app.test/settings]: Dark mode toggle does not turn on.',
          'Bug 3 [https://app.test/cart]: Promo popup blocks checkout button.',
        ].join('\n'),
        cacheStatus: 'miss',
        verifierVerdict: 'failed',
        selfHealOccurred: false,
        briefDigest: 'dx',
      }))
      ingest.handler(envelope(runId, 'testFinished', { testIndex: 0, testId: 't_check', name: 'Whole App Check', outcome: 'failed', durationMs: 2500 }))

      // Dependent test marked could not check
      ingest.handler(envelope(runId, 'testStarted', { testIndex: 1, testId: 't_dep', name: 'Order History' }))
      ingest.handler(envelope(runId, 'testFinished', {
        testIndex: 1,
        testId: 't_dep',
        name: 'Order History',
        outcome: 'blocked',
        durationMs: 0,
        failureSummary: 'Could not check: login failed',
      }))
      // Even if upstream falsely emits 'passed', real bugs must force final status to 'failed'.
      ingest.handler(envelope(runId, 'runFinished', { aggregateVerdict: 'passed' }))

      const report = buildPlainEnglishRunReport(db, runId)
      expect(report).not.toBeNull()
      expect(report!.status).toBe('failed')
      expect(report!.pagesChecked).toEqual(['https://app.test/settings', 'https://app.test/cart'])
      expect(report!.issues).toHaveLength(2)
      expect(report!.tests).toEqual([
        { testIndex: 0, testId: 't_check', name: 'Whole App Check', status: 'failed' },
        { testIndex: 1, testId: 't_dep', name: 'Order History', status: 'could_not_check', reason: 'Could not check: login failed' },
      ])
    } finally {
      try { db?.close() } catch { /* ignore */ }
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('labels missing Android device as Setup problem and marks test did_not_run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-qa-plain-setup-'))
    let db: DashboardDatabase | undefined
    try {
      db = new DashboardDatabase({ dbPath: join(dir, 'runs.db') })
      const runId = 'r_setup_fail'
      const ingest = createDashboardRunIngest({
        db,
        runId,
        targetName: 'chat',
        platform: 'android',
        members: [{ testId: 't_1', name: 'whatapss', filePath: 'tests/chat.yaml' }],
      })
      ingest.handler(envelope(runId, 'runStarted', {}))
      ingest.handler(envelope(runId, 'testFinished', {
        testIndex: 0,
        testId: 't_1',
        name: 'whatapss',
        outcome: 'failed',
        durationMs: 0,
        failureSummary: 'Device pixel-10-pro names no model, and this machine runs no Android device.',
      }))
      ingest.handler(envelope(runId, 'runFinished', { aggregateVerdict: 'failed' }))

      const report = buildPlainEnglishRunReport(db, runId)
      expect(report).not.toBeNull()
      expect(report!.tests[0]?.status).toBe('did_not_run')
      expect(report!.issues).toHaveLength(1)
      expect(report!.issues[0]?.type).toBe('Setup problem')
      expect(report!.issues[0]?.isSetupProblem).toBe(true)
      expect(report!.issues[0]?.technicalError).toBe(
        'Device pixel-10-pro names no model, and this machine runs no Android device.',
      )
    } finally {
      try { db?.close() } catch { /* ignore */ }
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('never invents issues for passed runs and serves HTTP endpoints', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-qa-plain-api-'))
    let db: DashboardDatabase | undefined
    try {
      db = new DashboardDatabase({ dbPath: join(dir, 'runs.db') })
      const runId = 'r_passed_clean'
      const ingest = createDashboardRunIngest({
        db,
        runId,
        targetName: 'myshopify',
        platform: 'web',
        members: [{ testId: 't_1', name: 'Web-tst', filePath: 'tests/web.yaml' }],
      })
      ingest.handler(envelope(runId, 'runStarted', {}))
      ingest.handler(envelope(runId, 'testStarted', { testIndex: 0, testId: 't_1', name: 'Web-tst' }))
      ingest.handler(envelope(runId, 'testFinished', { testIndex: 0, testId: 't_1', name: 'Web-tst', outcome: 'passed', durationMs: 800 }))
      ingest.handler(envelope(runId, 'runFinished', { aggregateVerdict: 'passed' }))

      expect(listPlainEnglishRunReports(db)).toHaveLength(1)

      const listRes = mockRes()
      await handleQaReportRoutes({ method: 'GET' } as IncomingMessage, listRes.res, '/api/qa/plain-reports', new URLSearchParams(), db)
      expect(listRes.statusCode()).toBe(200)
      const listJson = listRes.json() as { reports: Array<{ runId: string; issues: unknown[] }> }
      expect(listJson.reports[0]?.runId).toBe(runId)
      expect(listJson.reports[0]?.issues).toEqual([])

      const oneRes = mockRes()
      await handleQaReportRoutes({ method: 'GET' } as IncomingMessage, oneRes.res, `/api/qa/plain-reports/${runId}`, new URLSearchParams(), db)
      expect(oneRes.statusCode()).toBe(200)
    } finally {
      try { db?.close() } catch { /* ignore */ }
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('classifies all requested issue types accurately', () => {
    const crash = classifyPlainEnglishIssue({ rawError: 'Fatal exception: app crashed', testName: 't' })
    expect(crash.type).toBe('Crash')
    expect(crash.summary).toBe('Crash: App crashed.')
    expect(crash.technicalError).toBe('Fatal exception: app crashed')

    expect(classifyPlainEnglishIssue({ rawError: 'Dark mode does not turn on when tapped', stepText: 'Tap dark mode toggle', testName: 't' }).type).toBe('Button/Toggle')
    expect(classifyPlainEnglishIssue({ rawError: 'Permission popup blocked screen', testName: 't' }).type).toBe('Popup')

    const dropdown = classifyPlainEnglishIssue({ rawError: 'did not find some options in dropdown', testName: 't' })
    expect(dropdown.type).toBe('Dropdown')
    expect(dropdown.summary).toBe('Dropdown: Did not find some options in dropdown.')

    expect(classifyPlainEnglishIssue({ rawError: 'Text clipping on narrow layout', testName: 't' }).type).toBe('Display')
    expect(classifyPlainEnglishIssue({ rawError: 'Operation timed out after 30000ms', testName: 't' }).type).toBe('Slow')
    expect(classifyPlainEnglishIssue({ rawError: 'Unexpected checksum mismatch', testName: 't' }).type).toBe('Other')
    expect(classifyPlainEnglishIssue({ rawError: 'Device pixel-10-pro names no model, and this machine runs no Android device.', testName: 't' }).type).toBe('Setup problem')
  })
})
