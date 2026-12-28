import { createHash } from 'node:crypto'
import type { PlatformAdapter } from '@vostride/agent-qa-ctrl/adapter'
import type { Action, ElementInfo, ScreenState } from '@vostride/agent-qa-schema'
import { InfiniteLoopGuard } from './loop-guard.js'
import { isNonIdempotentOperation } from './recovery.js'

export type DiscoveredComponentKind =
  | 'activity'
  | 'screen'
  | 'button'
  | 'clickable'
  | 'menu'
  | 'navigation-drawer'
  | 'tab'
  | 'bottom-navigation'
  | 'input-field'
  | 'dropdown'
  | 'checkbox'
  | 'radio-button'
  | 'switch'
  | 'dialog'
  | 'popup'
  | 'settings'
  | 'splash-screen'
  | 'onboarding-screen'
  | 'permission'
  | 'main-feature'
  | 'scrollable-content'
  | 'back-navigation'
  | 'external-link'
  | 'background-foreground'

export interface DiscoveredElement {
  readonly elementKey: string
  readonly ref: string
  readonly kind: DiscoveredComponentKind
  readonly label: string
  readonly interactive: boolean
  readonly unsafeOrNonIdempotent: boolean
  readonly tested: boolean
}

export interface DiscoveredScreen {
  readonly screenId: string
  readonly activityOrUrl: string
  readonly title: string
  readonly screenKinds: readonly DiscoveredComponentKind[]
  readonly elements: DiscoveredElement[]
  readonly visitedCount: number
  readonly tested: boolean
  readonly features: readonly string[]
}

export interface NavigationEdge {
  readonly fromScreenId: string
  readonly toScreenId: string
  readonly actionSignature: string
  readonly succeeded: boolean
  readonly error?: string
}

export interface NavigationGraphSnapshot {
  readonly discoveredScreens: readonly DiscoveredScreen[]
  readonly visitedScreenIds: readonly string[]
  readonly testedScreenIds: readonly string[]
  readonly discoveredFeatures: readonly string[]
  readonly testedFeatures: readonly string[]
  readonly navigationPaths: readonly NavigationEdge[]
  readonly failedNavigationPaths: readonly NavigationEdge[]
  readonly unexploredAreas: readonly string[]
}

const DYNAMIC_TEXT_PATTERNS: ReadonlyArray<RegExp> = [
  /\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b/gi,
  /\b\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)?\b/gi,
  /\b\d+\s*(?:s|sec|secs|m|min|mins|h|hr|hrs|d|days)\s+ago\b/gi,
  /\b(?:sponsored|advertisement|ad\s+by|promoted)\b.*$/gim,
  /[$€£¥₹]\s*\d+(?:[.,]\d{1,2})?/g,
  /\b\d+\b/g,
]

/** Normalize dynamic timestamps, ad copy, prices, and counters so volatile content does not mint new screens. */
export function normalizeDynamicScreenText(text: string): string {
  let normalized = text.trim()
  for (const pattern of DYNAMIC_TEXT_PATTERNS) {
    normalized = normalized.replace(pattern, '#')
  }
  return normalized.replace(/\s+/g, ' ').trim().toLowerCase()
}

/**
 * Compute a deterministic, stable screen ID from activity/URL + structural element signatures.
 */
export function computeStableScreenId(screen: ScreenState): string {
  const activity = normalizeDynamicScreenText(screen.url ?? '')
  const elementSignatures = screen.elements
    .slice(0, 60)
    .map((el) => {
      const role = (el.role ?? '').toLowerCase()
      const stableLabel = normalizeDynamicScreenText(el.name || el.text || '')
      const resourceId = el.attributes?.['resource-id'] ?? ''
      return `${role}|${resourceId}|${stableLabel}`
    })
    .sort()

  const payload = `${activity}::${elementSignatures.join(';')}`
  const hash = createHash('sha256').update(payload).digest('hex').slice(0, 16)
  return `scr_${hash}`
}

export function classifyElementKind(el: ElementInfo): DiscoveredComponentKind {
  const role = (el.role ?? '').toLowerCase()
  const label = `${el.name ?? ''} ${el.text ?? ''} ${el.attributes?.['resource-id'] ?? ''}`.toLowerCase()

  if (label.includes('drawer') || label.includes('hamburger')) return 'navigation-drawer'
  if (label.includes('bottom_nav') || label.includes('bottom navigation')) return 'bottom-navigation'
  if (role === 'tab' || label.includes('tab')) return 'tab'
  if (role === 'menu' || role === 'menuitem' || label.includes('menu')) return 'menu'
  if (role === 'checkbox' || label.includes('checkbox')) return 'checkbox'
  if (role === 'radio' || label.includes('radio')) return 'radio-button'
  if (role === 'switch' || label.includes('switch') || label.includes('toggle')) return 'switch'
  if (role === 'combobox' || role === 'listbox' || label.includes('dropdown') || label.includes('spinner')) return 'dropdown'
  if (role === 'textbox' || role === 'searchbox' || label.includes('edittext') || label.includes('input')) return 'input-field'
  if (label.includes('setting')) return 'settings'
  if (label.includes('allow') && label.includes('permission')) return 'permission'
  if (label.includes('http://') || label.includes('https://') || label.includes('external')) return 'external-link'
  if (label.includes('back') || label.includes('navigate up')) return 'back-navigation'
  if (role === 'dialog' || label.includes('dialog')) return 'dialog'
  if (label.includes('scroll') || role === 'list' || role === 'scrollview') return 'scrollable-content'
  if (role === 'button') return 'button'
  return 'clickable'
}

export function detectScreenKinds(screen: ScreenState): DiscoveredComponentKind[] {
  const kinds = new Set<DiscoveredComponentKind>(['screen'])
  const url = (screen.url ?? '').toLowerCase()
  const tree = (screen.tree ?? '').toLowerCase()

  if (url) kinds.add('activity')
  if (url.includes('splash') || tree.includes('splash')) kinds.add('splash-screen')
  if (url.includes('onboard') || tree.includes('get started') || tree.includes('skip')) kinds.add('onboarding-screen')
  if (url.includes('setting') || tree.includes('settings')) kinds.add('settings')
  if (tree.includes('alertdialog') || tree.includes('dialog')) kinds.add('dialog')
  if (tree.includes('popupwindow') || tree.includes('popup')) kinds.add('popup')
  if (tree.includes('permission_allow_button') || tree.includes('grantpermissions')) kinds.add('permission')
  if (tree.includes('drawerlayout')) kinds.add('navigation-drawer')
  if (tree.includes('bottomnavigation')) kinds.add('bottom-navigation')
  if (tree.includes('scrollview') || tree.includes('recyclerview')) kinds.add('scrollable-content')

  for (const el of screen.elements) {
    kinds.add(classifyElementKind(el))
  }
  return [...kinds]
}

function deriveFeatureNames(screen: ScreenState): string[] {
  const url = (screen.url ?? '').trim()
  if (url) {
    const clean = url.replace(/^.*:\/\//, '').split(/[?#]/)[0] ?? url
    const segment = clean.split('/').filter(Boolean).pop() ?? clean
    if (segment) return [segment]
  }
  return ['main']
}

export class NavigationGraph {
  private readonly screens = new Map<string, DiscoveredScreen>()
  private readonly visitedIds = new Set<string>()
  private readonly testedIds = new Set<string>()
  private readonly features = new Set<string>()
  private readonly testedFeatureSet = new Set<string>()
  private readonly edges: NavigationEdge[] = []
  private readonly failedEdges: NavigationEdge[] = []

  recordScreen(screen: ScreenState, markTested = false): DiscoveredScreen {
    const screenId = computeStableScreenId(screen)
    this.visitedIds.add(screenId)
    if (markTested) this.testedIds.add(screenId)

    const features = deriveFeatureNames(screen)
    for (const f of features) {
      this.features.add(f)
      if (markTested) this.testedFeatureSet.add(f)
    }

    const existing = this.screens.get(screenId)
    const elements: DiscoveredElement[] = screen.elements.map((el) => {
      const label = (el.name || el.text || String(el.ref)).trim()
      const kind = classifyElementKind(el)
      const elementKey = `${screenId}:${kind}:${normalizeDynamicScreenText(label)}`
      const prev = existing?.elements.find((e) => e.elementKey === elementKey)
      return {
        elementKey,
        ref: String(el.ref),
        kind,
        label,
        interactive: el.state.enabled !== false,
        unsafeOrNonIdempotent: isNonIdempotentOperation(label),
        tested: prev?.tested ?? false,
      }
    })

    const updated: DiscoveredScreen = {
      screenId,
      activityOrUrl: screen.url ?? 'unknown',
      title: normalizeDynamicScreenText(screen.url ?? 'screen'),
      screenKinds: detectScreenKinds(screen),
      elements,
      visitedCount: (existing?.visitedCount ?? 0) + 1,
      tested: (existing?.tested ?? false) || markTested,
      features,
    }
    this.screens.set(screenId, updated)
    return updated
  }

  markElementTested(screenId: string, elementKey: string): void {
    const screen = this.screens.get(screenId)
    if (!screen) return
    const idx = screen.elements.findIndex((e) => e.elementKey === elementKey)
    if (idx === -1) return
    screen.elements[idx] = { ...screen.elements[idx]!, tested: true }
    this.testedIds.add(screenId)
    for (const f of screen.features) this.testedFeatureSet.add(f)
  }

  recordNavigation(edge: NavigationEdge): void {
    if (edge.succeeded) {
      this.edges.push(edge)
    } else {
      this.failedEdges.push(edge)
    }
  }

  snapshot(): NavigationGraphSnapshot {
    const discoveredScreens = [...this.screens.values()]
    const unexploredAreas: string[] = []
    for (const screen of discoveredScreens) {
      const remaining = screen.elements.filter((e) => e.interactive && !e.tested && !e.unsafeOrNonIdempotent)
      if (remaining.length > 0) {
        unexploredAreas.push(`${screen.screenId} (${remaining.length} untested elements)`)
      }
    }
    return {
      discoveredScreens,
      visitedScreenIds: [...this.visitedIds],
      testedScreenIds: [...this.testedIds],
      discoveredFeatures: [...this.features],
      testedFeatures: [...this.testedFeatureSet],
      navigationPaths: [...this.edges],
      failedNavigationPaths: [...this.failedEdges],
      unexploredAreas,
    }
  }
}

export interface ExplorationBudget {
  readonly maxSteps?: number
  readonly maxScreens?: number
  readonly maxDurationMs?: number
  readonly explicitTestsPending?: boolean
}

export interface ExplorationResult {
  readonly graph: NavigationGraphSnapshot
  readonly stepsExecuted: number
  readonly stoppedReason: 'budget-exhausted' | 'loop-detected' | 'explicit-tests-prioritized' | 'completed' | 'aborted'
  readonly skippedUnsafeElements: readonly string[]
}

/**
 * Autonomously explore an application UI within configurable budgets and loop prevention.
 * Explicit requested tests always take priority before exploratory testing.
 */
export async function exploreApplication(
  adapter: PlatformAdapter,
  budget: ExplorationBudget = {},
  abortSignal?: AbortSignal,
): Promise<ExplorationResult> {
  const graph = new NavigationGraph()
  if (budget.explicitTestsPending) {
    return {
      graph: graph.snapshot(),
      stepsExecuted: 0,
      stoppedReason: 'explicit-tests-prioritized',
      skippedUnsafeElements: [],
    }
  }

  const maxSteps = budget.maxSteps ?? 25
  const maxScreens = budget.maxScreens ?? 20
  const maxDurationMs = budget.maxDurationMs ?? 5 * 60_000
  const startedAt = performance.now()
  const loopGuard = new InfiniteLoopGuard()
  const skippedUnsafeElements: string[] = []
  let stepsExecuted = 0

  while (stepsExecuted < maxSteps) {
    if (abortSignal?.aborted) {
      return { graph: graph.snapshot(), stepsExecuted, stoppedReason: 'aborted', skippedUnsafeElements }
    }
    if (performance.now() - startedAt >= maxDurationMs) {
      return { graph: graph.snapshot(), stepsExecuted, stoppedReason: 'budget-exhausted', skippedUnsafeElements }
    }

    const screen = await adapter.observe()
    const current = graph.recordScreen(screen)
    if (graph.snapshot().discoveredScreens.length > maxScreens) {
      return { graph: graph.snapshot(), stepsExecuted, stoppedReason: 'budget-exhausted', skippedUnsafeElements }
    }

    for (const el of current.elements) {
      if (el.interactive && el.unsafeOrNonIdempotent && !skippedUnsafeElements.includes(el.elementKey)) {
        skippedUnsafeElements.push(el.elementKey)
      }
    }

    const candidate = current.elements.find(
      (el) => el.interactive && !el.tested && !el.unsafeOrNonIdempotent,
    )

    if (!candidate) {
      return { graph: graph.snapshot(), stepsExecuted, stoppedReason: 'completed', skippedUnsafeElements }
    }

    const actionSig = `tap:${candidate.elementKey}`
    const loopCheck = loopGuard.recordAction(actionSig, current.screenId)
    if (loopCheck.detected) {
      return { graph: graph.snapshot(), stepsExecuted, stoppedReason: 'loop-detected', skippedUnsafeElements }
    }

    graph.markElementTested(current.screenId, candidate.elementKey)
    stepsExecuted += 1

    const res = await adapter.execute({ type: 'tap', ref: candidate.ref } as unknown as Action).catch((err) => ({
      success: false,
      error: err instanceof Error ? err.message : String(err),
    }))
    const after = await adapter.observe().catch(() => screen)
    const nextScreen = graph.recordScreen(after)
    graph.recordNavigation({
      fromScreenId: current.screenId,
      toScreenId: nextScreen.screenId,
      actionSignature: actionSig,
      succeeded: res.success,
      ...(res.error ? { error: res.error } : {}),
    })
  }

  return { graph: graph.snapshot(), stepsExecuted, stoppedReason: 'budget-exhausted', skippedUnsafeElements }
}
