export {
  attemptAutomaticRecovery,
  classifyRecoveryFailure,
  isNonIdempotentOperation,
  selectRecoveryStrategy,
  type RecoveryAttemptRecord,
  type RecoveryContext,
  type RecoveryFailureCategory,
  type RecoveryHooks,
  type RecoveryOutcome,
  type RecoveryStrategyName,
} from './recovery.js'

export {
  detectIssuesFromEvidence,
  type BugDetectionInput,
  type DetectedBugKind,
  type DetectedIssue,
  type IssueClassification,
} from './bug-detection.js'

export {
  collectFailureEvidence,
  redactSensitiveEvidence,
  type CollectEvidenceInput,
  type ComprehensiveEvidenceRecord,
  type DeviceEnvironmentSnapshot,
} from './evidence.js'

export {
  CHECKPOINT_SCHEMA_VERSION,
  createFileCheckpointStore,
  prepareResumePlan,
  validateCheckpoint,
  type CheckpointProgress,
  type CheckpointStore,
  type ResumePlan,
  type RunCheckpoint,
} from './checkpoint.js'

export {
  InfiniteLoopGuard,
  type LoopDetectionKind,
  type LoopDetectionResult,
  type LoopGuardThresholds,
} from './loop-guard.js'

export {
  NavigationGraph,
  classifyElementKind,
  computeStableScreenId,
  detectScreenKinds,
  exploreApplication,
  normalizeDynamicScreenText,
  type DiscoveredComponentKind,
  type DiscoveredElement,
  type DiscoveredScreen,
  type ExplorationBudget,
  type ExplorationResult,
  type NavigationEdge,
  type NavigationGraphSnapshot,
} from './exploration.js'

export {
  evaluateGeneratedTestOutcome,
  generateTestCasesForScreen,
  type ExpectationSource,
  type GeneratedScenarioType,
  type GeneratedTestCase,
  type RequirementExpectation,
} from './test-generator.js'

export {
  COMPREHENSIVE_TESTING_MODULES,
  DEFAULT_PERFORMANCE_THRESHOLDS,
  evaluatePerformanceMetrics,
  runTestingModuleCheck,
  type DeviceCapabilityContext,
  type ModuleCheckResult,
  type PerformanceMetrics,
  type PerformanceThresholds,
  type TestingModuleId,
} from './testing-modules.js'

export {
  AD_FORMATS,
  evaluateAndroidAd,
  isVerifiedTestAd,
  type AdCandidate,
  type AdFormat,
  type AdTestResult,
} from './ad-testing.js'

export {
  calculateCoverage,
  type CoverageInput,
  type CoverageMetric,
  type CoverageReport,
  type UnexploredFeatureRecord,
} from './coverage.js'
