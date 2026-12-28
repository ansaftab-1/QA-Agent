import type { PlatformAdapter } from '@vostride/agent-qa-ctrl/adapter'
import type { Action, ScreenState } from '@vostride/agent-qa-schema'
import type { StepResult } from '../result.js'

export type RecoveryFailureCategory =
  | 'element-not-found'
  | 'element-not-clickable'
  | 'stale-element'
  | 'unexpected-dialog'
  | 'unexpected-popup'
  | 'incorrect-navigation'
  | 'temporary-loading'
  | 'app-crash'
  | 'app-freeze'
  | 'anr'
  | 'appium-connection-failure'
  | 'expired-appium-session'
  | 'device-disconnection'
  | 'app-backgrounded'
  | 'unknown'

export type RecoveryStrategyName =
  | 'relaunch-app'
  | 'foreground-app'
  | 'reconnect-appium'
  | 'dismiss-dialog-or-popup'
  | 'wait-for-loading'
  | 'navigate-back-or-alternative'
  | 'refresh-hierarchy-and-scroll'
  | 'none'

export interface RecoveryAttemptRecord {
  readonly attempt: number
  readonly strategy: RecoveryStrategyName
  readonly succeeded: boolean
  readonly verifiedAfterRetry: boolean
  readonly error?: string
  readonly durationMs: number
}

export interface RecoveryOutcome {
  readonly attempted: boolean
  readonly recovered: boolean
  readonly category: RecoveryFailureCategory
  readonly blockedNonIdempotent: boolean
  readonly attempts: readonly RecoveryAttemptRecord[]
  /** Always true when an underlying failure occurred so bugs are never hidden by recovery. */
  readonly preserveOriginalFailure: boolean
  readonly finalResult?: StepResult
}

export interface RecoveryHooks {
  relaunchApp?: () => Promise<void>
  foregroundApp?: () => Promise<void>
  reconnectSession?: () => Promise<void>
  dismissOverlay?: (screen: ScreenState) => Promise<boolean>
  navigateBack?: () => Promise<void>
  waitMs?: (ms: number) => Promise<void>
  readLogcat?: () => Promise<string | undefined>
}

export interface RecoveryContext {
  readonly adapter: PlatformAdapter
  readonly stepInstruction: string
  readonly action?: Action
  readonly originalResult: StepResult
  readonly maxRetries: number
  readonly retryStep: () => Promise<StepResult>
  readonly hooks?: RecoveryHooks
  readonly abortSignal?: AbortSignal
}

const NON_IDEMPOTENT_PATTERN =
  /\b(purchase|buy|pay|payment|checkout|place\s+order|confirm\s+order|submit\s+order|submit\s+payment|transfer|wire|send\s+money|delete\s+account|delete\s+all|permanently\s+delete|irreversible|unsubscribe|charge\s+card)\b/i

/**
 * Guard against repeating non-idempotent or destructive operations (purchases, submissions, deletes).
 */
export function isNonIdempotentOperation(instruction: string, action?: Action): boolean {
  if (NON_IDEMPOTENT_PATTERN.test(instruction)) return true
  if (action && 'text' in action && typeof action.text === 'string' && NON_IDEMPOTENT_PATTERN.test(action.text)) {
    return true
  }
  return false
}

/**
 * Classify a step/action failure into a concrete recovery category using error text, screen state, and logcat.
 */
export function classifyRecoveryFailure(
  errorMessage: string,
  screenState?: ScreenState,
  logcat?: string,
): RecoveryFailureCategory {
  const err = errorMessage.toLowerCase()
  const logs = (logcat ?? '').toLowerCase()

  if (err.includes('anr') || err.includes('application not responding') || logs.includes('anr in ')) {
    return 'anr'
  }
  if (
    err.includes('crash') ||
    err.includes('fatal exception') ||
    err.includes('instrumentation process crashed') ||
    logs.includes('fatal exception')
  ) {
    return 'app-crash'
  }
  if (err.includes('freeze') || err.includes('unresponsive') || err.includes('ui thread blocked')) {
    return 'app-freeze'
  }
  if (err.includes('invalid session id') || err.includes('session terminated') || err.includes('session expired')) {
    return 'expired-appium-session'
  }
  if (
    err.includes('econnrefused') ||
    err.includes('econnreset') ||
    err.includes('socket hang up') ||
    err.includes('appium') && err.includes('connect')
  ) {
    return 'appium-connection-failure'
  }
  if (err.includes('device offline') || err.includes('device not found') || err.includes('disconnected')) {
    return 'device-disconnection'
  }
  if (err.includes('background') || err.includes('not in foreground')) {
    return 'app-backgrounded'
  }
  if (err.includes('stale element') || err.includes('staleelementreference')) {
    return 'stale-element'
  }
  if (err.includes('not clickable') || err.includes('element click intercepted') || err.includes('obscured')) {
    return 'element-not-clickable'
  }
  if (err.includes('not found') || err.includes('no such element') || err.includes('unable to locate')) {
    return 'element-not-found'
  }
  if (err.includes('dialog') || err.includes('alert')) {
    return 'unexpected-dialog'
  }
  if (err.includes('popup') || err.includes('modal') || err.includes('overlay')) {
    return 'unexpected-popup'
  }
  if (err.includes('loading') || err.includes('spinner') || err.includes('still loading')) {
    return 'temporary-loading'
  }
  if (err.includes('wrong screen') || err.includes('unexpected screen') || err.includes('navigation')) {
    return 'incorrect-navigation'
  }

  // Check screen state for dialog/popup indicators if error was generic.
  const tree = (screenState?.tree ?? '').toLowerCase()
  if (tree.includes('alertdialog') || tree.includes('permission_allow_button')) {
    return 'unexpected-dialog'
  }
  if (tree.includes('progressbar') || tree.includes('loading')) {
    return 'temporary-loading'
  }

  return 'unknown'
}

export function selectRecoveryStrategy(category: RecoveryFailureCategory): RecoveryStrategyName {
  switch (category) {
    case 'app-crash':
    case 'app-freeze':
    case 'anr':
      return 'relaunch-app'
    case 'app-backgrounded':
      return 'foreground-app'
    case 'appium-connection-failure':
    case 'expired-appium-session':
    case 'device-disconnection':
      return 'reconnect-appium'
    case 'unexpected-dialog':
    case 'unexpected-popup':
      return 'dismiss-dialog-or-popup'
    case 'temporary-loading':
      return 'wait-for-loading'
    case 'incorrect-navigation':
      return 'navigate-back-or-alternative'
    case 'element-not-found':
    case 'element-not-clickable':
    case 'stale-element':
      return 'refresh-hierarchy-and-scroll'
    case 'unknown':
      return 'refresh-hierarchy-and-scroll'
  }
}

async function executeStrategy(
  strategy: RecoveryStrategyName,
  adapter: PlatformAdapter,
  hooks?: RecoveryHooks,
): Promise<void> {
  switch (strategy) {
    case 'relaunch-app': {
      if (hooks?.relaunchApp) {
        await hooks.relaunchApp()
        return
      }
      if (adapter.startFreshAttempt) {
        await adapter.startFreshAttempt()
      }
      return
    }
    case 'foreground-app': {
      if (hooks?.foregroundApp) {
        await hooks.foregroundApp()
        return
      }
      if (hooks?.relaunchApp) {
        await hooks.relaunchApp()
      }
      return
    }
    case 'reconnect-appium': {
      if (hooks?.reconnectSession) {
        await hooks.reconnectSession()
        return
      }
      if (adapter.startFreshAttempt) {
        await adapter.startFreshAttempt()
      }
      return
    }
    case 'dismiss-dialog-or-popup': {
      const screen = await adapter.observe().catch(() => undefined)
      if (screen && hooks?.dismissOverlay) {
        const dismissed = await hooks.dismissOverlay(screen)
        if (dismissed) return
      }
      if (hooks?.navigateBack) {
        await hooks.navigateBack()
        return
      }
      await adapter.execute({ type: 'navigate', to: 'back' } as unknown as Action).catch(() => undefined)
      return
    }
    case 'wait-for-loading': {
      if (hooks?.waitMs) {
        await hooks.waitMs(1500)
      } else {
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
      await adapter.observe().catch(() => undefined)
      return
    }
    case 'navigate-back-or-alternative': {
      if (hooks?.navigateBack) {
        await hooks.navigateBack()
        return
      }
      await adapter.execute({ type: 'navigate', to: 'back' } as unknown as Action).catch(() => undefined)
      return
    }
    case 'refresh-hierarchy-and-scroll': {
      await adapter.observe().catch(() => undefined)
      await adapter.execute({ type: 'scroll', direction: 'down' } as Action).catch(() => undefined)
      return
    }
    case 'none':
      return
  }
}

/**
 * Attempt automatic recovery for a failed step up to `maxRetries` times.
 * Never repeats non-idempotent operations and always preserves the original failure record.
 */
export async function attemptAutomaticRecovery(ctx: RecoveryContext): Promise<RecoveryOutcome> {
  const errorText = ctx.originalResult.error ?? 'Unknown failure'
  const logcat = await ctx.hooks?.readLogcat?.().catch(() => undefined)
  const screen = await ctx.adapter.observe().catch(() => undefined)
  const category = classifyRecoveryFailure(errorText, screen, logcat)

  if (isNonIdempotentOperation(ctx.stepInstruction, ctx.action)) {
    return {
      attempted: false,
      recovered: false,
      category,
      blockedNonIdempotent: true,
      attempts: [],
      preserveOriginalFailure: true,
    }
  }

  const maxRetries = Math.max(0, Math.min(ctx.maxRetries, 10))
  const attempts: RecoveryAttemptRecord[] = []
  const strategy = selectRecoveryStrategy(category)

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    if (ctx.abortSignal?.aborted) break
    const started = performance.now()
    try {
      await executeStrategy(strategy, ctx.adapter, ctx.hooks)
      const retried = await ctx.retryStep()
      const verified = retried.status === 'passed' || retried.status === 'healed'
      attempts.push({
        attempt,
        strategy,
        succeeded: verified,
        verifiedAfterRetry: verified,
        ...(retried.error ? { error: retried.error } : {}),
        durationMs: performance.now() - started,
      })
      if (verified) {
        return {
          attempted: true,
          recovered: true,
          category,
          blockedNonIdempotent: false,
          attempts,
          preserveOriginalFailure: true,
          finalResult: retried,
        }
      }
    } catch (err) {
      attempts.push({
        attempt,
        strategy,
        succeeded: false,
        verifiedAfterRetry: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: performance.now() - started,
      })
    }
  }

  return {
    attempted: attempts.length > 0,
    recovered: false,
    category,
    blockedNonIdempotent: false,
    attempts,
    preserveOriginalFailure: true,
  }
}
