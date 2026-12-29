// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PlainEnglishRunReport } from '@/lib/qa-api'
import ReportsPage from '@/pages/reports'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const fetchPlainEnglishReportsMock = vi.fn<(limit?: number) => Promise<PlainEnglishRunReport[]>>()

vi.mock('@/lib/qa-api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/qa-api')>('@/lib/qa-api')
  return {
    ...actual,
    fetchPlainEnglishReports: (...args: Parameters<typeof actual.fetchPlainEnglishReports>) =>
      fetchPlainEnglishReportsMock(...args),
  }
})

vi.mock('@/components/qa-reports-panel', () => ({
  QaReportsPanel: () => <div data-testid="qa-reports-panel" />,
}))

vi.mock('@/hooks/use-page-title', () => ({ usePageTitle: () => {} }))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const SAMPLE_REPORTS: PlainEnglishRunReport[] = [
  {
    runId: 'r_shop_fail',
    appName: 'ShopApp',
    platform: 'android',
    status: 'failed',
    startedAt: '2026-12-28T08:00:00.000Z',
    endedAt: '2026-12-28T08:05:00.000Z',
    pagesChecked: ['https://shop.test/settings', 'https://shop.test/home'],
    tests: [
      { testIndex: 0, testId: 't_1', name: 'Open Settings', status: 'passed' },
      { testIndex: 1, testId: 't_2', name: 'Toggle Dark Mode', status: 'failed' },
      { testIndex: 2, testId: 't_3', name: 'Order History', status: 'could_not_check', reason: 'login failed' },
    ],
    issues: [
      {
        id: 'i_1',
        type: 'Button/Toggle',
        isSetupProblem: false,
        summary: 'Button/Toggle: Dark mode does not turn on when tapped.',
        technicalError: 'RAW_TECH_ERROR_TOGGLE_42',
        testName: 'Toggle Dark Mode',
        stepLabel: 'Step 1: Tap dark mode toggle',
      },
    ],
  },
  {
    runId: 'r_chat_setup',
    appName: 'chat',
    platform: 'android',
    status: 'failed',
    startedAt: '2026-12-22T04:52:48.000Z',
    endedAt: '2026-12-22T04:52:51.000Z',
    tests: [
      { testIndex: 0, testId: 't_3', name: 'whatapss', status: 'did_not_run' },
    ],
    issues: [
      {
        id: 'i_2',
        type: 'Setup problem',
        isSetupProblem: true,
        summary: 'Setup problem: No Android device or emulator was running when the test tried to start.',
        technicalError: 'RAW_DEVICE_ERROR_99',
        testName: 'whatapss',
        stepLabel: null,
      },
    ],
  },
  {
    runId: 'r_web_pass',
    appName: 'myshopify',
    platform: 'web',
    status: 'passed',
    startedAt: '2026-12-23T07:46:07.000Z',
    endedAt: '2026-12-23T07:49:34.000Z',
    tests: [
      { testIndex: 0, testId: 't_4', name: 'Web-tst', status: 'passed' },
    ],
    issues: [],
  },
]

let container: HTMLDivElement
let root: Root
const writeTextMock = vi.fn().mockResolvedValue(undefined)

beforeEach(() => {
  fetchPlainEnglishReportsMock.mockReset().mockResolvedValue(SAMPLE_REPORTS)
  writeTextMock.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: writeTextMock },
    configurable: true,
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  container.remove()
  document.body.innerHTML = ''
})

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  })
}

async function renderPage(): Promise<void> {
  await act(async () => {
    root.render(<ReportsPage />)
  })
  await flush()
}

describe('ReportsPage plain-English expandable reports', () => {
  it('expands on click or arrow button on the same page with no run link', async () => {
    await renderPage()

    expect(container.querySelector('a[href*="/runs/"]')).toBeNull()
    const rows = Array.from(container.querySelectorAll('[data-bug-report-row]'))
    expect(rows).toHaveLength(3)

    // Collapsed by default
    expect(container.textContent).not.toContain('Tests performed')

    // Click report header to expand
    const header = rows[0]!.querySelector('[role="button"]') as HTMLElement
    await act(async () => {
      header.click()
    })
    expect(rows[0]!.textContent).toContain('Pages checked')
    expect(rows[0]!.textContent).toContain('https://shop.test/settings')
    expect(rows[0]!.textContent).toContain('Tests performed')
    expect(rows[0]!.textContent).toContain('could not check')
    expect(rows[0]!.textContent).toContain('login failed')
    expect(rows[0]!.textContent).toContain('Issues found')
    const pagesIdx = rows[0]!.textContent!.indexOf('Pages checked')
    const testsIdx = rows[0]!.textContent!.indexOf('Tests performed')
    const issuesIdx = rows[0]!.textContent!.indexOf('Issues found')
    expect(pagesIdx).toBeLessThan(testsIdx)
    expect(testsIdx).toBeLessThan(issuesIdx)
    expect(rows[0]!.textContent).toContain('Button/Toggle')
    expect(rows[0]!.textContent).toContain('Dark mode does not turn on when tapped.')
    expect(rows[0]!.textContent).not.toContain('Button/Toggle: Dark mode')

    // Technical details hidden by default
    expect(rows[0]!.textContent).not.toContain('RAW_TECH_ERROR_TOGGLE_42')

    // Open Technical details toggle
    const techBtn = Array.from(rows[0]!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Technical details'),
    )
    expect(techBtn).toBeDefined()
    await act(async () => {
      techBtn!.click()
    })
    expect(rows[0]!.textContent).toContain('RAW_TECH_ERROR_TOGGLE_42')

    // Arrow button toggles second report cleanly
    const arrowBtn = rows[1]!.querySelector('button[aria-label="Expand report"]') as HTMLButtonElement
    await act(async () => {
      arrowBtn.click()
    })
    expect(rows[1]!.textContent).toContain('Test did not run')
    expect(rows[1]!.textContent).toContain('Setup problem')
    expect(rows[1]!.textContent).toContain('No Android device or emulator was running')
    expect(rows[1]!.textContent).not.toContain('Setup problem: No Android device')

    // Third report (passed) shows No issues found
    const arrowBtn3 = rows[2]!.querySelector('button[aria-label="Expand report"]') as HTMLButtonElement
    await act(async () => {
      arrowBtn3.click()
    })
    expect(rows[2]!.textContent).toContain('No issues found')
  })

  it('copies plain-English text (without technical errors) via Copy All Bugs', async () => {
    await renderPage()

    const copyAllBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Copy All Bugs'),
    )
    expect(copyAllBtn).toBeDefined()
    await act(async () => {
      copyAllBtn!.click()
    })
    await flush()

    expect(writeTextMock).toHaveBeenCalledTimes(1)
    const copied = String(writeTextMock.mock.calls[0]![0])
    expect(copied).toContain('ShopApp')
    expect(copied).toContain('- Button/Toggle: Dark mode does not turn on when tapped.')
    expect(copied).not.toContain('[Button/Toggle] Button/Toggle:')
    expect(copied).toContain('Test did not run')
    expect(copied).not.toContain('RAW_TECH_ERROR_TOGGLE_42')
    expect(copied).not.toContain('RAW_DEVICE_ERROR_99')
  })

  it('supports search, filters, and Refresh', async () => {
    await renderPage()

    // Filter to Setup problem
    const setupFilter = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Setup problem'),
    )
    await act(async () => {
      setupFilter!.click()
    })
    expect(container.querySelectorAll('[data-bug-report-row]')).toHaveLength(1)

    // Switch back to All and search
    const allFilter = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.startsWith('All'),
    )
    await act(async () => {
      allFilter!.click()
    })
    const input = container.querySelector('input') as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, 'myshopify')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(container.querySelectorAll('[data-bug-report-row]')).toHaveLength(1)

    // Refresh calls API again
    const refreshBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Refresh'),
    )
    await act(async () => {
      refreshBtn!.click()
    })
    await flush()
    expect(fetchPlainEnglishReportsMock).toHaveBeenCalledTimes(2)
  })
})
