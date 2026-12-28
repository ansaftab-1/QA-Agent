import type { BoundingBox, ExecutionLifecycleStatus } from '@vostride/agent-qa-schema'

export const AD_FORMATS = [
  'app-open',
  'splash-interstitial',
  'banner',
  'native',
  'full-screen-native',
  'interstitial',
  'rewarded',
  'onboarding',
  'feature-opening',
] as const

export type AdFormat = (typeof AD_FORMATS)[number]

/** Official Google AdMob test ad unit prefixes and explicit test-mode markers. */
const GOOGLE_TEST_AD_PREFIX = 'ca-app-pub-3940256099942544'

export interface AdCandidate {
  readonly format: AdFormat
  readonly adUnitId?: string
  readonly isTestAdFlag?: boolean
  readonly labelText?: string
  readonly loaded: boolean
  readonly visible: boolean
  readonly bounds?: BoundingBox
  readonly overlappingAppBounds?: BoundingBox
  readonly closeButtonPresent?: boolean
  readonly closeButtonWorked?: boolean
  readonly appResponsiveAfterClose?: boolean
  readonly navigatedCorrectlyAfterDismiss?: boolean
  readonly rewardGrantedInTestMode?: boolean
  readonly loadFailureHandledGracefully?: boolean
  readonly networkInterruptionHandledGracefully?: boolean
  readonly blocksCoreFunctionality?: boolean
  readonly frequencyCount?: number
  readonly maxExpectedFrequency?: number
}

export interface AdTestResult {
  readonly format: AdFormat
  readonly status: ExecutionLifecycleStatus
  readonly isVerifiedTestAd: boolean
  readonly interactiveAllowed: boolean
  readonly issues: readonly string[]
  readonly summary: string
}

/**
 * Verify whether an advertisement is a known test/mock ad.
 * Never allow interactive clicks on live ads.
 */
export function isVerifiedTestAd(ad: Pick<AdCandidate, 'adUnitId' | 'isTestAdFlag' | 'labelText'>): boolean {
  if (ad.isTestAdFlag === true) return true
  if (ad.adUnitId && ad.adUnitId.startsWith(GOOGLE_TEST_AD_PREFIX)) return true
  if (ad.labelText && /\b(test\s*ad|mock\s*ad|sample\s*ad)\b/i.test(ad.labelText)) return true
  return false
}

function boxesOverlap(a: BoundingBox, b: BoundingBox): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

/**
 * Evaluate an Android advertisement across placement, visibility, close button, frequency,
 * overlap, load-failure, network interruption, and reward handling.
 * If test-ad status cannot be verified, interactive testing is strictly BLOCKED.
 */
export function evaluateAndroidAd(ad: AdCandidate): AdTestResult {
  const verified = isVerifiedTestAd(ad)
  if (!verified) {
    return {
      format: ad.format,
      status: 'blocked',
      isVerifiedTestAd: false,
      interactiveAllowed: false,
      issues: ['Test advertisement status could not be verified; interactive ad click blocked to prevent live ad interaction'],
      summary: `${ad.format} ad testing BLOCKED (live/unverified ad)`,
    }
  }

  const issues: string[] = []
  if (!ad.loaded && ad.loadFailureHandledGracefully === false) {
    issues.push('Ad failed to load and app did not handle failure gracefully')
  }
  if (ad.loaded && !ad.visible) {
    issues.push('Loaded ad is not visible')
  }
  if (ad.bounds && ad.overlappingAppBounds && boxesOverlap(ad.bounds, ad.overlappingAppBounds)) {
    issues.push('Ad overlaps core application UI elements')
  }
  if (ad.blocksCoreFunctionality) {
    issues.push('Ad blocks core application functionality')
  }
  if (
    ad.frequencyCount !== undefined &&
    ad.maxExpectedFrequency !== undefined &&
    ad.frequencyCount > ad.maxExpectedFrequency
  ) {
    issues.push(`Ad frequency ${ad.frequencyCount} exceeds max expected ${ad.maxExpectedFrequency}`)
  }
  if (
    ad.format === 'interstitial' ||
    ad.format === 'app-open' ||
    ad.format === 'splash-interstitial' ||
    ad.format === 'rewarded' ||
    ad.format === 'full-screen-native'
  ) {
    if (ad.loaded && ad.closeButtonPresent === false) {
      issues.push('Full-screen/interstitial ad is missing a close button')
    }
    if (ad.closeButtonWorked === false) {
      issues.push('Ad close button did not dismiss the ad')
    }
  }
  if (ad.appResponsiveAfterClose === false) {
    issues.push('Application became unresponsive after closing ad')
  }
  if (ad.navigatedCorrectlyAfterDismiss === false) {
    issues.push('Navigation failed or went to wrong screen after ad dismissal')
  }
  if (ad.format === 'rewarded' && ad.loaded && ad.rewardGrantedInTestMode === false) {
    issues.push('Rewarded test ad did not grant expected test reward')
  }
  if (ad.networkInterruptionHandledGracefully === false) {
    issues.push('Ad loading during network interruption broke app flow')
  }

  return {
    format: ad.format,
    status: issues.length === 0 ? 'passed' : 'failed',
    isVerifiedTestAd: true,
    interactiveAllowed: true,
    issues,
    summary:
      issues.length === 0
        ? `${ad.format} test ad verified cleanly`
        : `${ad.format} test ad failed ${issues.length} check(s)`,
  }
}
