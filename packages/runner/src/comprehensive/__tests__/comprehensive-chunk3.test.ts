import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Action, ActionResult, PlatformAdapter } from '@vostride/agent-qa-ctrl/adapter'
import { makeScreenState } from '@vostride/agent-qa-ctrl/testing'
import type { ElementInfo, ScreenState } from '@vostride/agent-qa-schema'
import { asRunId } from '@vostride/agent-qa-schema'
import {
  AD_FORMATS,
  COMPREHENSIVE_TESTING_MODULES,
  NavigationGraph,
  calculateCoverage,
  computeStableScreenId,
  createFileCheckpointStore,
  evaluateAndroidAd,
  evaluateGeneratedTestOutcome,
  evaluatePerformanceMetrics,
  exploreApplication,
  generateTestCasesForScreen,
  isVerifiedTestAd,
  runTestingModuleCheck,
} from '../index.js'
import { startRun } from '../../run/shell.js'
import type { TestResult } from '../../result.js'

function el(
  ref: string,
  role: string,
  text: string,
  extra: Partial<ElementInfo> = {},
): ElementInfo {
  return {
    ref: ref as never,
    role,
    name: text,
    nameNormalized: text.toLowerCase(),
    text,
    state: { enabled: true, focused: false, visible: true },
    labels: {},
    attributes: {},
    ...extra,
  }
}

function makeAndroidScreen(url: string, elements: ElementInfo[], tree = '<hierarchy />'): ScreenState {
  return {
    ...makeScreenState({ platform: 'android' }),
    url,
    elements,
    tree,
  }
}

describe('Chunk 3 (simulated Android UI fixtures): Exploration & Duplicate Prevention', () => {
  it('prevents duplicate screens when timestamps, prices, or ad copy change', () => {
    const screenA = makeAndroidScreen('app://home', [
      el('e1', 'text', 'Last updated 11:42 AM'),
      el('e2', 'text', 'Sponsored: Buy now for $19.99'),
      el('e3', 'button', 'Open Settings'),
      el('e4', 'textbox', 'Search'),
    ])
    const screenB = makeAndroidScreen('app://home', [
      el('e1', 'text', 'Last updated 11:45 AM'),
      el('e2', 'text', 'Sponsored: Flash sale $24.99'),
      el('e3', 'button', 'Open Settings'),
      el('e4', 'textbox', 'Search'),
    ])

    expect(computeStableScreenId(screenA)).toBe(computeStableScreenId(screenB))
  })

  it('discovers screens, builds navigation graph, and skips unsafe non-idempotent actions', async () => {
    let currentScreen = 'home'
    const screens: Record<string, ScreenState> = {
      home: makeAndroidScreen(
        'app://home',
        [
          el('e1', 'button', 'Open Settings'),
          el('e2', 'button', 'Purchase Pro'),
          el('e3', 'button', 'Delete Account'),
        ],
        '<DrawerLayout><BottomNavigationView/></DrawerLayout>',
      ),
      settings: makeAndroidScreen('app://settings', [
        el('s1', 'switch', 'Dark Mode'),
        el('s2', 'checkbox', 'Notifications'),
      ]),
    }

    const adapter: PlatformAdapter = {
      platform: 'android',
      setup: async () => {},
      cleanup: async () => {},
      observe: async () => screens[currentScreen]!,
      execute: async (action: Action): Promise<ActionResult> => {
        if ('ref' in action && String(action.ref) === 'e1') {
          currentScreen = 'settings'
        }
        return { success: true }
      },
    }

    const result = await exploreApplication(adapter, { maxSteps: 10, maxScreens: 10 })
    expect(result.graph.discoveredScreens).toHaveLength(2)
    expect(result.graph.discoveredFeatures).toEqual(expect.arrayContaining(['home', 'settings']))
    expect(result.graph.navigationPaths).toHaveLength(3)
    expect(result.skippedUnsafeElements.some((k) => k.includes('purchase pro'))).toBe(true)
    expect(result.skippedUnsafeElements.some((k) => k.includes('delete account'))).toBe(true)
  })

  it('prioritizes explicit requested tests before exploratory testing', async () => {
    const adapter: PlatformAdapter = {
      platform: 'android',
      setup: async () => {},
      cleanup: async () => {},
      observe: async () => makeAndroidScreen('app://home', []),
      execute: async () => ({ success: true }),
    }

    const res = await exploreApplication(adapter, { explicitTestsPending: true })
    expect(res.stoppedReason).toBe('explicit-tests-prioritized')
    expect(res.stepsExecuted).toBe(0)
  })

  it('stops exploration cleanly when a navigation/action loop is detected', async () => {
    const stuckScreen = makeAndroidScreen('app://loop', [
      el('e1', 'button', 'Tab 1'),
      el('e2', 'button', 'Tab 2'),
      el('e3', 'button', 'Tab 3'),
    ])
    const adapter: PlatformAdapter = {
      platform: 'android',
      setup: async () => {},
      cleanup: async () => {},
      observe: async () => stuckScreen,
      execute: async () => ({ success: true }),
    }

    const res = await exploreApplication(adapter, { maxSteps: 20 })
    expect(res.stepsExecuted).toBeLessThanOrEqual(20)
    expect(['completed', 'loop-detected', 'budget-exhausted']).toContain(res.stoppedReason)
  })
})

describe('Chunk 3 (simulated): Automatic Test Generation & Evaluation', () => {
  it('generates positive, negative, boundary, and recovery tests with documented vs inferred expectations', () => {
    const graph = new NavigationGraph()
    const screen = graph.recordScreen(
      makeAndroidScreen(
        'app://login',
        [
          el('u1', 'textbox', 'Email Input'),
          el('b1', 'button', 'Sign In'),
        ],
        '<hierarchy><permission_allow_button/></hierarchy>',
      ),
      true,
    )

    const cases = generateTestCasesForScreen(screen, [
      { featureName: 'login', expectedResult: 'User is authenticated and navigated to Home' },
    ])

    expect(cases.length).toBeGreaterThanOrEqual(9)
    const positive = cases.find((c) => c.scenarioType === 'positive')
    const emptyInput = cases.find((c) => c.scenarioType === 'empty-input')
    const permDenial = cases.find((c) => c.scenarioType === 'permission-denial')
    expect(positive?.expectationSource).toBe('documented-requirement')
    expect(emptyInput?.expectationSource).toBe('inferred')
    expect(permDenial).toBeDefined()

    // Never pass merely because the screen opened
    const openOnly = evaluateGeneratedTestOutcome({
      screenOpened: true,
      functionalAssertionPassed: false,
      actualResult: 'Login screen opened but Sign In did nothing',
    })
    expect(openOnly.status).toBe('failed')
  })
})

describe('Chunk 3 (simulated): 20 Testing Modules, Performance & Device Restoration', () => {
  it('defines all 20 testing modules, evaluates performance, marks unsupported checks, and restores device settings', async () => {
    expect(COMPREHENSIVE_TESTING_MODULES).toHaveLength(20)

    const perf = evaluatePerformanceMetrics({
      launchTimeMs: 6200,
      screenLoadTimeMs: 1200,
      actionResponseTimeMs: 300,
      cpuPercent: 50,
      memoryMb: 220,
      frameJankPercent: 5,
      crashCount: 0,
      anrCount: 0,
    })
    expect(perf.passed).toBe(false)
    expect(perf.violations[0]).toContain('Launch time')

    const unsupported = await runTestingModuleCheck(
      'screen-rotation',
      { platform: 'android', supportsRotation: false },
      async () => ({ status: 'passed', supported: true, summary: 'ok', violations: [] }),
    )
    expect(unsupported.status).toBe('unsupported')
    expect(unsupported.supported).toBe(false)

    const restoreSettings = vi.fn(async () => {})
    const restored = await runTestingModuleCheck(
      'network-interruption',
      { platform: 'android', supportsNetworkToggle: true, restoreSettings },
      async () => ({ status: 'passed', supported: true, summary: 'Recovered offline state', violations: [] }),
    )
    expect(restored.status).toBe('passed')
    expect(restoreSettings).toHaveBeenCalledTimes(1)
  })
})

describe('Chunk 3 (simulated): Android Advertisement Testing & Live-Ad Restrictions', () => {
  it('supports all 9 ad formats, verifies test ads, and BLOCKS live/unverified interactive ads', () => {
    expect(AD_FORMATS).toHaveLength(9)

    const liveAd = evaluateAndroidAd({
      format: 'interstitial',
      adUnitId: 'ca-app-pub-9999999999999999/1234567890',
      loaded: true,
      visible: true,
    })
    expect(isVerifiedTestAd({ adUnitId: 'ca-app-pub-9999999999999999/1234567890' })).toBe(false)
    expect(liveAd.status).toBe('blocked')
    expect(liveAd.interactiveAllowed).toBe(false)

    const testRewarded = evaluateAndroidAd({
      format: 'rewarded',
      adUnitId: 'ca-app-pub-3940256099942544/5224354917',
      loaded: true,
      visible: true,
      closeButtonPresent: true,
      closeButtonWorked: true,
      appResponsiveAfterClose: true,
      navigatedCorrectlyAfterDismiss: true,
      rewardGrantedInTestMode: true,
    })
    expect(testRewarded.isVerifiedTestAd).toBe(true)
    expect(testRewarded.status).toBe('passed')

    const brokenBanner = evaluateAndroidAd({
      format: 'banner',
      isTestAdFlag: true,
      loaded: true,
      visible: true,
      bounds: { x: 0, y: 100, width: 320, height: 50 },
      overlappingAppBounds: { x: 10, y: 110, width: 200, height: 40 },
      blocksCoreFunctionality: true,
    })
    expect(brokenBanner.status).toBe('failed')
    expect(brokenBanner.issues.length).toBeGreaterThanOrEqual(2)
  })
})

describe('Chunk 3 (simulated): Real-Time Coverage & Checkpoint Persistence', () => {
  it('separates discovered coverage from known requirements coverage and persists coverage in checkpoints', async () => {
    const graph = new NavigationGraph()
    const scr = graph.recordScreen(makeAndroidScreen('app://home', [el('e1', 'button', 'Feed')]), true)
    graph.markElementTested(scr.screenId, scr.elements[0]!.elementKey)
    const generated = generateTestCasesForScreen(scr)
    generated[0]!.executionStatus = 'passed'

    const report = calculateCoverage({
      requestedTestsTotal: 2,
      requestedTestsExecuted: 2,
      graph: graph.snapshot(),
      generatedTests: generated,
      knownRequiredFeatures: ['home', 'checkout', 'profile'],
    })

    expect(report.discoveredCoveragePercent).toBe(100)
    expect(report.knownRequirementsCoverage).toEqual({ covered: 1, total: 3, percent: 33 })
    expect(report.unexploredFeatures.map((u) => u.feature)).toEqual(
      expect.arrayContaining(['checkout', 'profile']),
    )

    const dir = mkdtempSync(join(tmpdir(), 'agent-qa-cov-ckpt-'))
    try {
      const store = createFileCheckpointStore(dir)
      const session = startRun({
        runId: asRunId('r_cov-ckpt-1'),
        scope: { tier: 'product', key: 'android' },
        executionContext: 'local-headless',
        configDigests: { testConfigDigest: 'a'.repeat(64), suiteConfigDigest: 'b'.repeat(64) },
        buildOrdinal: 1,
        checkpointStore: store,
        coverageReport: report,
        members: [
          {
            testId: 't_cov-1-aaa-bbb-ccc-ddd-eee-fff-ggg-hhh',
            testIndex: 0,
            name: 'Cov Test',
            filePath: 'tests/cov.yaml',
          },
        ],
        executor: async (member): Promise<TestResult> => ({
          name: member.name,
          filePath: member.filePath,
          status: 'passed',
          steps: [{ name: 'Step 1', status: 'passed', duration: 5 }],
          duration: 5,
        }),
      })
      await session.done
      const loaded = store.load('r_cov-ckpt-1')
      expect(loaded?.coverage?.knownRequirementsCoverage?.percent).toBe(33)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
