import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DashboardDatabase } from '../db/database.js'
import { CentralizedBugManager } from '../bugs/bug-manager.js'
import { QaReportStore, generateFinalQaReport } from '../reports/qa-report-generator.js'
import { exportReportToFormat } from '../reports/exporters.js'
import { handleQaReportRoutes } from '../reports/report-routes.js'

function mockRes() {
  let statusCode = 200
  let headers: Record<string, string> = {}
  let body: Buffer = Buffer.alloc(0)
  const res = {
    writeHead(code: number, hdrs: Record<string, string> = {}) {
      statusCode = code
      headers = hdrs
      return res
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        body = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')
      }
    },
  } as unknown as ServerResponse
  return {
    res,
    result: () => ({ statusCode, headers, body }),
  }
}

describe('Chunk 4 (synthetic fixtures): Centralized Bug Management, Dedup & Reports', () => {
  it('persists bugs immediately, deduplicates identical signatures, and keeps unrelated bugs separate', () => {
    const db = new DashboardDatabase({ dbPath: ':memory:' })
    const bugs = new CentralizedBugManager(db.getSqliteDatabase())

    const first = bugs.recordBug({
      runId: 'r_synth-1',
      testCaseId: 'tc_1',
      title: 'Checkout crash on Pay button',
      description: 'App crashes with NPE when tapping Pay',
      appName: 'ShopDemo',
      appPackage: 'com.demo.shop',
      appVersion: '1.2.0',
      featureName: 'Checkout',
      screenName: 'PaymentScreen',
      bugCategory: 'app-crash',
      issueClassification: 'confirmed-app-bug',
      failedAction: 'tap:pay',
      expectedResult: 'Payment confirmation shown',
      actualResult: 'FATAL EXCEPTION: NullPointerException at line 102',
      stackTrace: 'java.lang.NullPointerException\n  at com.demo.shop.Pay.run(Pay.kt:102)',
      screenshotBefore: 'decision-screenshot:before1',
      screenshotAfter: 'decision-screenshot:after1',
      androidLogcat: 'E/AndroidRuntime: password=secret123',
      deviceModel: 'Pixel 10 Pro',
      androidVersion: '16',
    })

    expect(first.bugId).toMatch(/^bug_/)
    expect(first.severity).toBe('HIGH')
    expect(first.priority).toBe('P1')
    expect(first.occurrenceCount).toBe(1)
    expect(first.androidLogcat).not.toContain('secret123')

    // Same bug on a second test case -> deduplicated into primary record
    const dup = bugs.recordBug({
      runId: 'r_synth-1',
      testCaseId: 'tc_2',
      title: 'Checkout crash on Pay button (retry)',
      description: 'App crashes with NPE when tapping Pay',
      appName: 'ShopDemo',
      appPackage: 'com.demo.shop',
      appVersion: '1.2.0',
      featureName: 'Checkout',
      screenName: 'PaymentScreen',
      bugCategory: 'app-crash',
      issueClassification: 'confirmed-app-bug',
      failedAction: 'tap:pay',
      expectedResult: 'Payment confirmation shown',
      actualResult: 'FATAL EXCEPTION: NullPointerException at line 102',
      stackTrace: 'java.lang.NullPointerException\n  at com.demo.shop.Pay.run(Pay.kt:102)',
      screenshotBefore: 'decision-screenshot:before2',
      screenshotAfter: 'decision-screenshot:after2',
    })

    expect(dup.bugId).toBe(first.bugId)
    expect(dup.occurrenceCount).toBe(2)
    expect(dup.affectedTestIds).toEqual(['tc_1', 'tc_2'])
    expect(bugs.getOccurrences(first.bugId)).toHaveLength(2)

    // Unrelated bug with similar title on a different screen/error -> NOT merged
    const unrelated = bugs.recordBug({
      runId: 'r_synth-1',
      testCaseId: 'tc_3',
      title: 'Checkout crash on Pay button',
      description: 'Different screen validation failure',
      appPackage: 'com.demo.shop',
      featureName: 'Profile',
      screenName: 'ProfileScreen',
      bugCategory: 'incorrect-validation',
      issueClassification: 'confirmed-app-bug',
      actualResult: 'Invalid email accepted',
    })
    expect(unrelated.bugId).not.toBe(first.bugId)
    expect(unrelated.severity).toBe('MEDIUM')
    expect(unrelated.priority).toBe('P2')

    // Editable severity/priority
    const edited = bugs.updateBug(first.bugId, { severity: 'CRITICAL', priority: 'P0', editableNotes: 'Confirmed blocker' })
    expect(edited?.severity).toBe('CRITICAL')
    expect(edited?.priority).toBe('P0')
    expect(edited?.editableNotes).toBe('Confirmed blocker')
  })

  it('generates accurate final reports (including interrupted & empty runs) and exports PDF, HTML, XLSX, JSON', () => {
    const db = new DashboardDatabase({ dbPath: ':memory:' })
    const bugs = new CentralizedBugManager(db.getSqliteDatabase())

    bugs.recordBug({
      runId: 'r_synth-rep',
      testCaseId: 'tc_1',
      title: 'App crash on Launch',
      description: 'Cannot launch app on cold start',
      appName: 'ShopDemo',
      appPackage: 'com.demo.shop',
      appVersion: '2.0.0',
      featureName: 'Startup',
      screenName: 'SplashScreen',
      bugCategory: 'app-crash',
      issueClassification: 'confirmed-app-bug',
      blocksAppLaunch: true,
      actualResult: 'Cannot launch main activity',
    })
    bugs.recordBug({
      runId: 'r_synth-rep',
      testCaseId: 'tc_2',
      title: 'Clipped label on Settings',
      description: 'Minor text clipping',
      featureName: 'Settings',
      screenName: 'SettingsScreen',
      bugCategory: 'text-clipping',
      issueClassification: 'suspected-app-bug',
      actualResult: 'Text truncated on narrow screen',
    })
    bugs.recordBug({
      runId: 'r_synth-rep',
      testCaseId: 'tc_3',
      title: 'Appium socket timeout',
      description: 'Infrastructure drop',
      bugCategory: 'infrastructure',
      issueClassification: 'environment-failure',
      actualResult: 'ECONNREFUSED 127.0.0.1:4723',
    })

    const report = generateFinalQaReport({
      runId: 'r_synth-rep',
      appName: 'ShopDemo',
      appVersion: '2.0.0',
      deviceInfo: 'Pixel 10 Pro (Android 16)',
      startedAt: '2026-12-23T05:00:00.000Z',
      endedAt: '2026-12-23T05:10:00.000Z',
      durationMs: 600_000,
      verdict: 'failed',
      completionStatus: 'manually-stopped',
      testCases: [
        { testCaseId: 'tc_1', name: 'Launch Test', featureName: 'Startup', status: 'failed', durationMs: 1200, error: 'Cannot launch' },
        { testCaseId: 'tc_2', name: 'Settings Test', featureName: 'Settings', status: 'passed', durationMs: 800 },
        { testCaseId: 'tc_3', name: 'Checkout Test', featureName: 'Checkout', status: 'blocked', durationMs: 0, error: 'Blocked' },
        { testCaseId: 'tc_4', name: 'Profile Test', featureName: 'Profile', status: 'untested', durationMs: 0 },
      ],
      bugs: bugs.listBugs({ runId: 'r_synth-rep' }),
      coverage: {
        requestedTestCoverage: { covered: 2, total: 4, percent: 50 },
        featureCoverage: { covered: 2, total: 4, percent: 50 },
        screenCoverage: { covered: 2, total: 4, percent: 50 },
        elementCoverage: { covered: 5, total: 10, percent: 50 },
        navigationCoverage: { covered: 1, total: 2, percent: 50 },
        generatedTestCoverage: { covered: 2, total: 4, percent: 50 },
        discoveredCoveragePercent: 50,
        unexploredFeatures: [{ feature: 'Checkout', reason: 'Blocked by startup failure' }],
      },
      performance: {
        launchTimeMs: 4200,
        screenLoadTimeMs: 900,
        actionResponseTimeMs: 250,
        cpuPercent: 42,
        memoryMb: 195,
        frameJankPercent: 4,
        crashCount: 1,
        anrCount: 0,
      },
    })

    expect(report.testExecutionSummary).toMatchObject({
      totalPlanned: 4,
      totalExecuted: 2,
      passed: 1,
      failed: 1,
      blocked: 1,
      untested: 1,
      passPercentage: 50,
    })
    expect(report.bugSummary).toMatchObject({
      totalUniqueConfirmedBugs: 1,
      totalSuspectedIssues: 1,
      criticalBugs: 1,
      environmentFailures: 1,
    })

    // Generate & verify all 4 export formats + save synthetic sample files
    const outDir = 'C:/Users/ansaf/.gemini/antigravity/brain/67c28db8-3ff9-4727-a082-620a75cd57cf/scratch/sample-reports'
    mkdirSync(outDir, { recursive: true })

    const jsonExp = exportReportToFormat(report, 'json')
    writeFileSync(join(outDir, 'sample-report.json'), jsonExp.data)
    const parsedJson = JSON.parse(readFileSync(join(outDir, 'sample-report.json'), 'utf8'))
    expect(parsedJson.bugSummary.totalUniqueConfirmedBugs).toBe(1)

    const htmlExp = exportReportToFormat(report, 'html')
    writeFileSync(join(outDir, 'sample-report.html'), htmlExp.data)
    const htmlStr = htmlExp.data.toString('utf8')
    expect(htmlStr).toContain('filterBugs()')
    expect(htmlStr).toContain('App crash on Launch')

    const xlsxExp = exportReportToFormat(report, 'xlsx')
    writeFileSync(join(outDir, 'sample-report.xlsx'), xlsxExp.data)
    expect(xlsxExp.data.subarray(0, 2).toString('utf8')).toBe('PK')
    const xlsxRaw = xlsxExp.data.toString('latin1')
    expect(xlsxRaw).toContain('xl/worksheets/sheet11.xml')

    const pdfExp = exportReportToFormat(report, 'pdf')
    writeFileSync(join(outDir, 'sample-report.pdf'), pdfExp.data)
    const pdfStr = pdfExp.data.toString('utf8')
    expect(pdfStr.startsWith('%PDF-1.4')).toBe(true)
    expect(pdfStr).toContain('%%EOF')
    expect(pdfStr).toContain('Page 1 of ')

    // Empty report handling
    const emptyReport = generateFinalQaReport({
      runId: 'r_empty',
      appName: 'EmptyApp',
      deviceInfo: 'Android',
      startedAt: '2026-12-23T05:00:00.000Z',
      endedAt: '2026-12-23T05:00:01.000Z',
      durationMs: 1000,
      verdict: 'passed',
      completionStatus: 'completed',
      testCases: [],
      bugs: [],
    })
    expect(emptyReport.testExecutionSummary.passPercentage).toBe(0)
    expect(exportReportToFormat(emptyReport, 'pdf').data.toString('utf8')).toContain('%PDF-1.4')
  })

  it('serves QA summary, issue filtering, evidence, and report downloads via backend routes', async () => {
    const db = new DashboardDatabase({ dbPath: ':memory:' })
    const runId = db.insertRun({
      id: 'r_route-qa-1',
      name: 'RouteQA',
      status: 'failed',
      duration: 500,
      startedAt: '2026-12-23T05:00:00.000Z',
      endedAt: '2026-12-23T05:00:00.500Z',
    })
    const bugMgr = new CentralizedBugManager(db.getSqliteDatabase())
    const bug = bugMgr.recordBug({
      runId,
      testCaseId: 'tc_r1',
      title: 'Broken login button',
      description: 'Tap does nothing',
      bugCategory: 'non-working-button',
      issueClassification: 'confirmed-app-bug',
      actualResult: 'No navigation occurred',
    })

    // 1. Summary endpoint
    const sumMock = mockRes()
    await handleQaReportRoutes({ method: 'GET' } as IncomingMessage, sumMock.res, `/api/qa/runs/${runId}/summary`, new URLSearchParams(), db)
    expect(sumMock.result().statusCode).toBe(200)
    expect(JSON.parse(sumMock.result().body.toString('utf8')).summary.bugSummary.totalUniqueConfirmedBugs).toBe(1)

    // 2. Issues list & filter
    const listMock = mockRes()
    await handleQaReportRoutes({ method: 'GET' } as IncomingMessage, listMock.res, '/api/qa/issues', new URLSearchParams('severity=MEDIUM'), db)
    expect(listMock.result().statusCode).toBe(200)
    expect(JSON.parse(listMock.result().body.toString('utf8')).issues).toHaveLength(1)

    // 3. Issue evidence
    const evMock = mockRes()
    await handleQaReportRoutes({ method: 'GET' } as IncomingMessage, evMock.res, `/api/qa/issues/${bug.bugId}/evidence`, new URLSearchParams(), db)
    expect(evMock.result().statusCode).toBe(200)
    expect(JSON.parse(evMock.result().body.toString('utf8')).occurrences).toHaveLength(1)

    // 4. Persist report & download XLSX/PDF
    const store = new QaReportStore(db.getSqliteDatabase())
    const rep = generateFinalQaReport({
      runId,
      appName: 'RouteQA',
      deviceInfo: 'Android',
      startedAt: '2026-12-23T05:00:00.000Z',
      endedAt: '2026-12-23T05:00:00.500Z',
      durationMs: 500,
      verdict: 'failed',
      completionStatus: 'completed',
      testCases: [],
      bugs: [bug],
    })
    store.save(rep)

    const dlMock = mockRes()
    await handleQaReportRoutes({ method: 'GET' } as IncomingMessage, dlMock.res, `/api/qa/reports/${rep.reportId}/download`, new URLSearchParams('format=xlsx'), db)
    expect(dlMock.result().statusCode).toBe(200)
    expect(dlMock.result().headers['Content-Disposition']).toContain('.xlsx')

    // 5. Reject unsafe IDs (path traversal guard)
    const badMock = mockRes()
    await handleQaReportRoutes({ method: 'GET' } as IncomingMessage, badMock.res, '/api/qa/reports/..%2Fetc/download', new URLSearchParams('format=pdf'), db)
    expect(badMock.result().statusCode).toBe(400)
  })
})
