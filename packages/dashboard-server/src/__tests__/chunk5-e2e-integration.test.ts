import { mkdtempSync, rmSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { asRunId } from '@vostride/agent-qa-schema'
import { makeScreenState } from '@vostride/agent-qa-ctrl/testing'
import type { PlatformAdapter } from '@vostride/agent-qa-ctrl/adapter'
import {
  attemptAutomaticRecovery,
  createFileCheckpointStore,
  prepareResumePlan,
  startRun,
  type RunMemberDescriptor,
  type StepResult,
  type TestResult,
} from '@vostride/agent-qa-runner'
import { DashboardDatabase } from '../db/database.js'
import { CentralizedBugManager } from '../bugs/bug-manager.js'
import { QaReportStore, generateFinalQaReport } from '../reports/qa-report-generator.js'
import { exportReportToFormat } from '../reports/exporters.js'
import { handleQaReportRoutes } from '../reports/report-routes.js'
import {
  LiveQaController,
  RECOMMENDED_COMPREHENSIVE_QA_SETTINGS,
  defaultComprehensiveSettingsPath,
} from '../reports/live-qa-controller.js'

function mockAdapter(): PlatformAdapter {
  return {
    platform: 'android',
    setup: async () => {},
    cleanup: async () => {},
    observe: async () => makeScreenState({ platform: 'android' }),
    execute: async () => ({ success: true }),
    screenshot: async () => Buffer.from('png'),
  }
}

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
  return { res, result: () => ({ statusCode, headers, body }) }
}

describe('Chunk 5 End-to-End Integration (10-test controlled scenario)', () => {
  it('executes all 10 tests continuously, recovers crash/Appium, deduplicates bugs, saves checkpoints, and exports 4 report formats', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-qa-chunk5-e2e-'))
    let db: DashboardDatabase | undefined
    try {
      db = new DashboardDatabase({ dbPath: join(dir, 'runs.db') })
      const bugMgr = new CentralizedBugManager(db.getSqliteDatabase())
      const reportStore = new QaReportStore(db.getSqliteDatabase())
      const ckptStore = createFileCheckpointStore(join(dir, 'checkpoints'))

      const runId = asRunId('r_chunk5-e2e-10tests')
      db.insertRun({
        id: runId,
        name: 'ShopAndroidApp',
        status: 'running',
        duration: 0,
        startedAt: '2026-12-23T06:00:00.000Z',
        endedAt: '2026-12-23T06:00:00.000Z',
        platform: 'android',
      })

      const testNames = [
        'Test 1: Successful application launch',
        'Test 2: Successful onboarding',
        'Test 3: Deliberately broken button',
        'Test 4: Successful navigation',
        'Test 5: Simulated application crash',
        'Test 6: Successful automatic recovery',
        'Test 7: Invalid input validation failure',
        'Test 8: Successful settings navigation',
        'Test 9: Simulated Appium interruption',
        'Test 10: Successful final independent test',
      ]

      const members: RunMemberDescriptor[] = testNames.map((name, idx) => ({
        testId: `t_e2e-${idx + 1}-aaa-bbb-ccc-ddd-eee-fff`,
        testIndex: idx,
        name,
        filePath: `tests/e2e-${idx + 1}.yaml`,
        failFastGroup: 'android-comprehensive-suite',
      }))

      const relaunchApp = vi.fn(async () => {})
      const reconnectSession = vi.fn(async () => {})
      const attempted: string[] = []

      const session = startRun({
        runId,
        scope: { tier: 'product', key: 'ShopAndroidApp' },
        executionContext: 'local-headless',
        configDigests: { testConfigDigest: 'a'.repeat(64), suiteConfigDigest: 'b'.repeat(64) },
        buildOrdinal: 1,
        members,
        continueOnFailure: true,
        checkpointStore: ckptStore,
        executor: async (member, ctx): Promise<TestResult> => {
          attempted.push(member.name)
          const idx = ctx.testIndex

          if (idx === 2) {
            // Test 3: Deliberately broken button
            bugMgr.recordBug({
              runId,
              testCaseId: member.testId,
              title: 'Submit button unresponsive',
              description: 'Tapping Submit does not trigger action',
              appName: 'ShopAndroidApp',
              appPackage: 'com.demo.shop',
              featureName: 'Checkout',
              screenName: 'CartScreen',
              bugCategory: 'non-working-button',
              issueClassification: 'confirmed-app-bug',
              actualResult: 'Button tap produced no navigation or state change',
              screenshotBefore: 'decision-screenshot:s3_before',
              screenshotAfter: 'decision-screenshot:s3_after',
            })
            return {
              name: member.name,
              filePath: member.filePath,
              status: 'failed',
              steps: [{ name: 'Tap Submit', status: 'failed', duration: 15, error: 'Broken button' }],
              duration: 15,
              failureSummary: 'Broken button',
            }
          }

          if (idx === 4) {
            // Test 5: Simulated application crash (recorded as unrecoverable crash)
            bugMgr.recordBug({
              runId,
              testCaseId: member.testId,
              title: 'App crash in Feed',
              description: 'FATAL EXCEPTION: main',
              appName: 'ShopAndroidApp',
              appPackage: 'com.demo.shop',
              featureName: 'Feed',
              screenName: 'FeedScreen',
              bugCategory: 'app-crash',
              issueClassification: 'confirmed-app-bug',
              actualResult: 'FATAL EXCEPTION: NullPointerException',
              stackTrace: 'java.lang.NullPointerException\n  at Feed.kt:42',
            })
            return {
              name: member.name,
              filePath: member.filePath,
              status: 'failed',
              steps: [{ name: 'Scroll Feed', status: 'failed', duration: 20, error: 'FATAL EXCEPTION' }],
              duration: 20,
              failureSummary: 'FATAL EXCEPTION',
            }
          }

          if (idx === 5) {
            // Test 6: Successful automatic recovery after crash
            const rec = await attemptAutomaticRecovery({
              adapter: mockAdapter(),
              stepInstruction: 'Open Profile',
              originalResult: { name: 'Open Profile', status: 'failed', duration: 10, error: 'FATAL EXCEPTION: crash' },
              maxRetries: 3,
              hooks: { relaunchApp },
              retryStep: async (): Promise<StepResult> => ({ name: 'Open Profile', status: 'passed', duration: 10 }),
            })
            expect(rec.recovered).toBe(true)
            return {
              name: member.name,
              filePath: member.filePath,
              status: 'passed',
              steps: [{ name: 'Open Profile', status: 'passed', duration: 20 }],
              duration: 20,
            }
          }

          if (idx === 6) {
            // Test 7: Invalid input validation failure (and duplicate check)
            const bugInput = {
              runId,
              testCaseId: member.testId,
              title: 'Invalid email accepted',
              description: 'Form accepts malformed email',
              appPackage: 'com.demo.shop',
              featureName: 'Signup',
              screenName: 'SignupScreen',
              bugCategory: 'incorrect-validation',
              issueClassification: 'confirmed-app-bug' as const,
              actualResult: 'Malformed email accepted',
            }
            bugMgr.recordBug(bugInput)
            bugMgr.recordBug({ ...bugInput, testCaseId: `${member.testId}_dup` })
            return {
              name: member.name,
              filePath: member.filePath,
              status: 'failed',
              steps: [{ name: 'Enter bad email', status: 'failed', duration: 10, error: 'Validation failed' }],
              duration: 10,
              failureSummary: 'Validation failed',
            }
          }

          if (idx === 8) {
            // Test 9: Simulated Appium interruption -> reconnects & recovers
            const rec = await attemptAutomaticRecovery({
              adapter: mockAdapter(),
              stepInstruction: 'Tap Notifications',
              originalResult: { name: 'Tap Notifications', status: 'failed', duration: 10, error: 'Invalid session id' },
              maxRetries: 3,
              hooks: { reconnectSession },
              retryStep: async (): Promise<StepResult> => ({ name: 'Tap Notifications', status: 'passed', duration: 10 }),
            })
            expect(rec.recovered).toBe(true)
            return {
              name: member.name,
              filePath: member.filePath,
              status: 'passed',
              steps: [{ name: 'Tap Notifications', status: 'passed', duration: 20 }],
              duration: 20,
            }
          }

          return {
            name: member.name,
            filePath: member.filePath,
            status: 'passed',
            steps: [{ name: member.name, status: 'passed', duration: 10 }],
            duration: 10,
          }
        },
      })

      const completion = await session.done

      // Verify all 10 tests ran, 7 passed, 3 failed, 0 skipped, verdict = failed
      expect(attempted).toHaveLength(10)
      expect(completion.verdict).toBe('failed')
      expect(completion.handoff.tests.filter((t) => t.outcome === 'passed')).toHaveLength(7)
      expect(completion.handoff.tests.filter((t) => t.outcome === 'failed')).toHaveLength(3)
      expect(completion.handoff.tests.filter((t) => t.outcome === 'skipped')).toHaveLength(0)
      expect(relaunchApp).toHaveBeenCalledTimes(1)
      expect(reconnectSession).toHaveBeenCalledTimes(1)

      // Verify duplicate bug handling (Test 7 recorded twice -> 1 unique bug with occurrenceCount 2)
      const allBugs = bugMgr.listBugs({ runId })
      expect(allBugs).toHaveLength(3)
      const valBug = allBugs.find((b) => b.bugCategory === 'incorrect-validation')
      expect(valBug?.occurrenceCount).toBe(2)

      // Verify durable checkpoint saved
      const loadedCkpt = ckptStore.load(runId)
      expect(loadedCkpt?.completedTests).toHaveLength(7)
      expect(loadedCkpt?.failedTests).toHaveLength(3)
      expect(prepareResumePlan(loadedCkpt!, members).remainingMembers).toHaveLength(0)

      // Generate final QA report & verify all 4 export formats
      const report = generateFinalQaReport({
        runId,
        appName: 'ShopAndroidApp',
        appVersion: '3.1.0',
        deviceInfo: 'Pixel 10 Pro (Android 16)',
        startedAt: '2026-12-23T06:00:00.000Z',
        endedAt: '2026-12-23T06:01:00.000Z',
        durationMs: 60_000,
        verdict: completion.verdict,
        completionStatus: 'completed',
        testCases: completion.handoff.tests.map((t, i) => ({
          testCaseId: members[i]!.testId,
          name: members[i]!.name,
          status: t.outcome === 'healed' ? 'passed' : t.outcome,
          durationMs: 10,
        })),
        bugs: allBugs,
      })
      reportStore.save(report)

      for (const fmt of ['pdf', 'html', 'xlsx', 'json'] as const) {
        const exp = exportReportToFormat(report, fmt)
        expect(exp.data.length).toBeGreaterThan(100)
      }

      // Verify Live QA controls (start -> pause -> resume -> stop partial report) & settings APIs
      const liveCtrl = new LiveQaController(db, defaultComprehensiveSettingsPath(db.dbPath))
      expect(liveCtrl.loadSettings()).toEqual(RECOMMENDED_COMPREHENSIVE_QA_SETTINGS)

      const started = liveCtrl.startComprehensive('LiveShopApp')
      expect(started.ok).toBe(true)
      // Duplicate start prevented
      expect(liveCtrl.startComprehensive('LiveShopApp').ok).toBe(false)
      expect(liveCtrl.pause().ok).toBe(true)
      expect(liveCtrl.resume().ok).toBe(true)
      const stopped = liveCtrl.stopAndFinalize()
      expect(stopped.ok).toBe(true)
      expect(stopped.report).not.toBeNull()

      // Verify HTTP route `/api/qa/settings` & `/api/qa/live/status`
      const sRes = mockRes()
      await handleQaReportRoutes({ method: 'GET' } as IncomingMessage, sRes.res, '/api/qa/settings', new URLSearchParams(), db)
      expect(sRes.result().statusCode).toBe(200)
      const lRes = mockRes()
      await handleQaReportRoutes({ method: 'GET' } as IncomingMessage, lRes.res, '/api/qa/live/status', new URLSearchParams(), db)
      expect(lRes.result().statusCode).toBe(200)
    } finally {
      try {
        db?.close()
      } catch {
        // ignore close errors
      }
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
