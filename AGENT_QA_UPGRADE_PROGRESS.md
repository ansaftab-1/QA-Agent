# Agent-QA Autonomous Android QA Upgrade Progress

## Project Overview
5-chunk upgrade of the `agent-qa` monorepo to build a comprehensive autonomous Android QA testing system while preserving existing functionality, ChatGPT/Claude subscription auth, and backward compatibility.

---

## Chunk 1: Repository Analysis, Configuration Foundation & Continuous Execution

### 1. Repository Architecture Analysis

| Subsystem | Package(s) | Key Responsibilities |
| --- | --- | --- |
| **Schemas & Contracts** | `@vostride/agent-qa-schema`, `@vostride/agent-qa-ids` | Canonical IDs, run/member/step DTOs, `RunStatus`, `MemberTestOutcome`, bus events, handoffs |
| **Core Config & Parsing** | `@vostride/agent-qa-core` | `agent-qa.config.yaml` Zod schemas (`UseSchema`, `UseOverrideSchema`), test/suite YAML parsing, retired-key scanning |
| **Control & Adapters** | `@vostride/agent-qa-ctrl`, `@vostride/agent-qa-web`, `@vostride/agent-qa-android`, `@vostride/agent-qa-ios` | `PlatformAdapter` contract, action dispatch (`dispatch.ts`), Playwright web adapter, WebDriverIO/Appium Android & iOS adapters |
| **Execution Engine & Scheduler** | `@vostride/agent-qa-runner`, `@vostride/agent-qa-runner-local` | `runSession` (`shell.ts`) suite/run scheduler, `runMemberTest` / `runMemberAttempt` (`member-runner.ts`), AI planner/verifier loop (`loop/index.ts`), verdict derivation (`verdict.ts`) |
| **CLI & Host** | `agent-qa` (`packages/cli`) | `run` command (`run.ts`), suite/test discovery, member settings resolution, daemon/dashboard host |
| **Dashboard Backend & UI** | `@vostride/agent-qa-dashboard`, `@vostride/agent-qa-dashboard-ui` | SQLite (`runs.db` via `node:sqlite`), HTTP/WS routes, live run streaming, React 19 + Vite UI |
| **Auth & Plugins** | `@vostride/agent-qa-plugin-kit`, `@vostride/agent-qa-subscription-auth` | ChatGPT (OpenAI subscription) and Claude (Anthropic subscription) auth plugins |
| **MCP & Knowledge** | `@vostride/agent-qa-mcp`, `@vostride/agent-qa-knowledge-local`, `@vostride/agent-qa-agent` | MCP server tools, memidex knowledge retrieval/curation |

### 2. Root Cause of Original Stopping Behavior

1. **Suite-level fail-fast (`failFastGroup` / `poisonedGroups`)**:
   - In `packages/cli/src/commands/run.ts`, every suite member is assigned `failFastGroup: prepared.suiteKey`.
   - In `packages/runner/src/run/shell.ts`, when a member finishes with `outcome === 'failed' || outcome === 'timeout'` (and is neither quarantined nor a `remoteRefusal`), `member.failFastGroup` is added to `poisonedGroups`.
   - Subsequent members in the same `failFastGroup` hit `poisonedGroups.has(member.failFastGroup)` and are immediately skipped via `publishSkipped()`, terminating the rest of the suite after a single failure.
2. **Step-level dependencies & abort handling (`packages/runner/src/run/member-runner.ts`)**:
   - `runMemberAttempt` executes steps sequentially and continues after a failed step unless `config.abortSignal.aborted` is true, **but** there was no prerequisite/dependency tracking (`dependsOn`) to mark dependent steps `blocked` while continuing independent steps, nor `untested`/`timeout` step status tracking.
3. **Planner limits (`packages/runner/src/loop/index.ts`)**:
   - `PlannerConfig` defaults (`maxActions`, `maxPlanningTurns`, `previousStepCount`) trigger `limitStop`, failing the step when exceeded. Comprehensive mode requires higher defaults (`100` actions, `100` planner calls, `15` previous steps context).
4. **Timeouts & overall run timeout (`packages/runner/src/run/shell.ts`, `member-runner.ts`)**:
   - `member-runner.ts` enforces per-step and per-test timeouts via `AbortController`, but `runSession` (`shell.ts`) had no configurable overall run timeout (e.g., 8 hours for comprehensive mode).
5. **Exceptions (`packages/runner/src/run/member-runner.ts`, `shell.ts`)**:
   - Uncaught step exceptions are caught in `runMemberAttempt`'s `try/catch` and converted to a failed `StepResult`, while member executor throws in `shell.ts` are caught and converted to a failed `TestResult`.

### 3. Chunk 1 Implementation Plan
- **Configuration Foundation**: Add `comprehensive` mode schema and defaults (`continueOnFailure`, `autoRecovery`, `maxActionsPerStep: 100`, `maxPlannerCallsPerStep: 100`, `previousStepsContext: 15`, `maxRecoveryRetries: 3`, `stepTimeout: 30m`, `testTimeout: 180m`, `runTimeout: 8h`, `screenshotOnFailure: true`, `autoCheckpoint: true`, `autoBugReport: true`) in `@vostride/agent-qa-core`, plus step `id` and `dependsOn` in `TestStepSchema`.
- **Execution Statuses**: Add canonical `ExecutionLifecycleStatus` (`pending`, `running`, `passed`, `failed`, `blocked`, `skipped`, `untested`, `cancelled`, `timeout`) in `@vostride/agent-qa-schema` and extend `StepStatus` / `TestStatus` in `@vostride/agent-qa-runner`.
- **Continuous Execution Engine**:
  - Add `continueOnFailure` / `comprehensive` support to `RunSessionConfig` (`shell.ts`) so poisoned-group fail-fast skipping is disabled when enabled, plus `runTimeoutMs` enforcement.
  - Add `dependsOn` prerequisite checking in `member-runner.ts` so dependent steps with failed/blocked/timeout/cancelled prerequisites are marked `blocked` while independent steps continue, and preserve failure evidence and overall failed verdict.
  - Wire `comprehensive` settings from `packages/cli/src/commands/run.ts` and `member-run-settings.ts`.
- **Automated Verification**: Add unit/integration tests covering 5-test pass/fail/pass/fail/pass, dependent step blocking, manual cancellation, timeout handling, exception handling, and backward compatibility.

### 4. Modified Files (Chunk 1)
- [AGENT_QA_UPGRADE_PROGRESS.md](file:///d:/C-QA-Project/agent-qa/AGENT_QA_UPGRADE_PROGRESS.md) — Persistent architecture & upgrade progress log.
- [packages/schema/src/run/run-status.ts](file:///d:/C-QA-Project/agent-qa/packages/schema/src/run/run-status.ts) — Added `EXECUTION_LIFECYCLE_STATUSES`, `ExecutionLifecycleStatus`, `mapExecutionStatusToRunStatus`, and `mapExecutionStatusToMemberOutcome`.
- [packages/schema/src/run/index.ts](file:///d:/C-QA-Project/agent-qa/packages/schema/src/run/index.ts) & [packages/schema/src/index.ts](file:///d:/C-QA-Project/agent-qa/packages/schema/src/index.ts) — Re-exported lifecycle status types and mappers.
- [packages/core/src/schema/comprehensive.ts](file:///d:/C-QA-Project/agent-qa/packages/core/src/schema/comprehensive.ts) — Added `ComprehensiveConfigSchema`, `COMPREHENSIVE_DEFAULTS`, and `resolveComprehensiveConfig`.
- [packages/core/src/schema/use-schema.ts](file:///d:/C-QA-Project/agent-qa/packages/core/src/schema/use-schema.ts) — Added `comprehensive` to `UseSchema` and `UseOverrideSchema`.
- [packages/core/src/schema/test-schema.ts](file:///d:/C-QA-Project/agent-qa/packages/core/src/schema/test-schema.ts) — Added optional `id` and `dependsOn` prerequisite references on `TestStepSchema`.
- [packages/core/src/schema/index.ts](file:///d:/C-QA-Project/agent-qa/packages/core/src/schema/index.ts) — Exported comprehensive config schema and resolver.
- [packages/runner/src/result.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/result.ts) — Extended `StepStatus` and `TestStatus` with `blocked`, `untested`, `timeout`, added `lifecycleStatus`, `blockedBy`, and `toBusStepStatus`.
- [packages/runner/src/run/verdict.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/verdict.ts) — Updated `deriveMemberOutcome` and `deriveAggregateVerdict` to handle `timeout`, `blocked`, `untested`, and `runTimedOut`.
- [packages/runner/src/run/ports.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/ports.ts) — Added `continueOnFailure` and `runTimeoutMs` to `RunConfig`.
- [packages/runner/src/run/shell.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/shell.ts) — Disabled `failFastGroup` poisoning when `continueOnFailure` is enabled and enforced `runTimeoutMs`.
- [packages/runner/src/run/member-runner.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/member-runner.ts) — Added `dependsOn` prerequisite checking (marking dependent steps `blocked` while continuing independent steps), `continueOnFailure`, and `recordUntestedSteps`.
- [packages/runner/src/loop/index.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/loop/index.ts) & [packages/runner/src/run/step-read-finalization.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/step-read-finalization.ts) — Mapped extended step statuses at the bus event boundary (`toBusStepStatus`).
- [packages/cli/src/commands/member-run-settings.ts](file:///d:/C-QA-Project/agent-qa/packages/cli/src/commands/member-run-settings.ts) & [packages/cli/src/commands/run.ts](file:///d:/C-QA-Project/agent-qa/packages/cli/src/commands/run.ts) — Resolved `comprehensive` defaults and wired `continueOnFailure` / `failFastGroup` bypass into suite and direct runs.
- [packages/core/src/schema/__tests__/comprehensive-config.test.ts](file:///d:/C-QA-Project/agent-qa/packages/core/src/schema/__tests__/comprehensive-config.test.ts) — Automated tests for comprehensive config defaults, overrides, validation, and step `dependsOn`.
- [packages/runner/src/run/__tests__/comprehensive-execution.test.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/__tests__/comprehensive-execution.test.ts) — Automated tests for 5-test Pass/Fail/Pass/Fail/Pass continuous execution, backward compatibility, dependent step `BLOCKED`, exception handling, manual cancellation, `runTimeoutMs`, and 9-status mapping.

### 5. Verification Results (Chunk 1)
- **Core Tests** (`comprehensive-config.test.ts` + `use-retries-and-video.test.ts`): **17 passed / 17 total**
- **Runner Tests** (`comprehensive-execution.test.ts` + `verdict.test.ts`): **33 passed / 33 total**
- **CLI Tests** (`member-run-settings.test.ts`): **11 passed / 11 total**
- **Typecheck** (`turbo typecheck --filter=@vostride/agent-qa-schema --filter=@vostride/agent-qa-core --filter=@vostride/agent-qa-runner --filter=agent-qa`): **27/27 tasks passed**
- **Builds**:
  - `turbo build --concurrency=2 --filter=@vostride/agent-qa-schema --filter=@vostride/agent-qa-core --filter=@vostride/agent-qa-runner`: **passed**
  - `packages/cli` (`tsdown.cmd`): **passed** (`[attw] No problems found`, `[publint] No issues found`)

### 6. Remaining / Future Chunks
- **Chunk 3–5**: Autonomous exploration/discovery, comprehensive bug-report export & dashboard UI integration, and real Android device E2E validation.
- Pre-existing `failureSummary` single-step formatting assertion in `packages/runner/src/run/__tests__/member-runner.test.ts:983` (`'element not found'` vs `'failed: element not found'`, unrelated to Chunks 1–2).

---

## Chunk 2: Automatic Recovery, Bug Detection, Evidence Collection, Checkpoints & Loop Prevention

### 1. Implemented Components
- **Automatic Error Recovery** ([recovery.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/recovery.ts)):
  - Classifies 15 failure categories (`app-crash`, `anr`, `app-freeze`, `app-backgrounded`, `appium-connection-failure`, `expired-appium-session`, `device-disconnection`, `unexpected-dialog`, `unexpected-popup`, `temporary-loading`, `incorrect-navigation`, `element-not-found`, `element-not-clickable`, `stale-element`, `unknown`).
  - Enforces `isNonIdempotentOperation` guard so purchases, payments, checkouts, and destructive submissions are never blindly repeated.
  - Executes targeted recovery strategies (relaunch, foreground, Appium reconnect, overlay dismiss, loading wait, back/alternative navigation, hierarchy refresh + scroll), retries up to `maxRecoveryRetries` (default `3`), verifies each retry, and preserves the original failure record.
- **Intelligent Bug Detection & Classification** ([bug-detection.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/bug-detection.ts)):
  - Detects 17 defect types (`app-crash`, `anr`, `app-freeze`, `non-working-button`, `broken-navigation`, `incorrect-redirect`, `missing-functionality`, `blank-screen`, `infinite-loading`, `unexpected-error`, `incorrect-validation`, `permission-issue`, `data-persistence`, `ui-overlapping`, `text-clipping`, `incorrect-alignment`, `performance-degradation`).
  - Separates `confirmed-app-bug`, `suspected-app-bug`, `automation-failure`, `environment-failure`, `configuration-failure`, and `ai-model-failure`.
- **Evidence Collection & Redaction** ([evidence.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/evidence.ts)):
  - Captures `ComprehensiveEvidenceRecord` (`issueId`, `timestamp`, `testName`, `featureName`, `currentScreen`, `currentAction`, `expectedResult`, `actualResult`, `screenshotBeforeRef`, `screenshotAfterRef`, `uiHierarchy`, `androidLogcat`, `stackTrace`, `deviceInfo`, `androidVersion`, `appVersion`, `screenRecordingRef`, `reproductionAttempts`, `recoveryOutcome`, `detectedIssues`) **before** recovery runs.
  - Redacts project secrets, bearer tokens, API keys, passwords, and emails via `redactSensitiveEvidence`.
- **Durable Checkpoint & Resume** ([checkpoint.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/checkpoint.ts), [shell.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/shell.ts), [member-runner.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/member-runner.ts)):
  - Atomic JSON checkpoint persistence (`createFileCheckpointStore`), validation (`validateCheckpoint`), and safe resume (`prepareResumePlan`) skipping already-completed/failed/blocked tests and completed steps (`completedStepKeys`).
- **Infinite Loop Prevention** ([loop-guard.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/loop-guard.ts)):
  - `InfiniteLoopGuard` detects repeated identical actions, screen navigation cycles (`A -> B -> A -> B`), repeated failed recoveries, no-progress execution, and repeated identical AI plans.

### 2. Modified & Created Files (Chunk 2)
- [packages/runner/src/comprehensive/recovery.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/recovery.ts)
- [packages/runner/src/comprehensive/bug-detection.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/bug-detection.ts)
- [packages/runner/src/comprehensive/evidence.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/evidence.ts)
- [packages/runner/src/comprehensive/checkpoint.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/checkpoint.ts)
- [packages/runner/src/comprehensive/loop-guard.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/loop-guard.ts)
- [packages/runner/src/comprehensive/index.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/index.ts)
- [packages/runner/src/index.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/index.ts)
- [packages/runner/src/run/ports.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/ports.ts)
- [packages/runner/src/run/shell.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/shell.ts)
- [packages/runner/src/run/member-runner.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/member-runner.ts)
- [packages/runner/src/comprehensive/__tests__/comprehensive-chunk2.test.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/__tests__/comprehensive-chunk2.test.ts)

### 3. Verification Results (Chunk 2 — Simulated Tests)
- `packages/runner` (`comprehensive-chunk2.test.ts`, `comprehensive-execution.test.ts`, `verdict.test.ts`): **44 passed / 44 total** (simulated — no physical Android device attached)
- `packages/core` (`comprehensive-config.test.ts`): **5 passed / 5 total**
- `packages/cli` (`member-run-settings.test.ts`): **11 passed / 11 total**
- `turbo typecheck --filter=@vostride/agent-qa-schema --filter=@vostride/agent-qa-core --filter=@vostride/agent-qa-runner --filter=agent-qa`: **27/27 tasks passed**
- `packages/runner` (`tsdown.cmd`): **Built cleanly** (`[attw] No problems found`, `[publint] No issues found`)

---

## Chunk 4: Centralized Bug Management, Duplicate Detection & Multi-Format QA Reporting

### 1. Database Changes
- Added idempotent, backward-compatible SQLite tables in [schema.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/db/schema.ts) (`QA_BUGS_SCHEMA_SQL`) and ensured on open in [database.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/db/database.ts) (`SCHEMA_VERSION = 3` preserved):
  - `qa_bugs`: primary deduplicated bug records (unique `bug_id`, `signature`, `run_id`, title/description, app/package/version, feature/screen, category, `issue_classification`, `severity`, `priority`, `severity_reason`, preconditions, steps to reproduce, expected/actual, screenshots before/after, screen recording ref, redacted logcat/stack trace, device model, Android version, `occurrence_count`, `recovery_status`, `supporting_evidence_json`, `recommended_action`, `affected_test_ids_json`, `editable_notes`).
  - `qa_bug_occurrences`: per-occurrence evidence and timestamps linked to `qa_bugs(bug_id)`.
  - `qa_reports`: persisted `FinalQaReport` JSON snapshots per run.

### 2. Implemented Features
- **Centralized Bug Manager & Deduplication** ([bug-manager.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/bugs/bug-manager.ts)):
  - Immediate SQLite persistence (`recordBug`) with credential/token/email redaction (`redactSensitiveEvidence`).
  - Explainable, editable `CRITICAL`/`HIGH`/`MEDIUM`/`LOW` severity and independent `P0`/`P1`/`P2`/`P3` priority (`classifySeverityAndPriority`, `updateBug`).
  - Structural duplicate detection (`computeBugSignature`) across `appPackage`, `featureName`, `screenName`, `bugCategory`, normalized error, stack trace signature, failed action, and expected/actual results — never merging unrelated bugs by title alone.
- **Final QA Report Generator** ([qa-report-generator.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/reports/qa-report-generator.ts)):
  - Generates Executive Summary, Test Execution Summary, Bug Summary (separating confirmed bugs, suspected issues, automation failures, and environment issues), Coverage Summary, Detailed Bug Reports, and evidence-based Developer Recommendations for completed, manually-stopped, timed-out, infrastructure-failed, interrupted-resumed, and empty runs.
- **Downloadable Report Formats** ([exporters.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/reports/exporters.ts)):
  - **PDF** (`exportReportPdf`): Multi-page PDF 1.4 with vector severity bar chart, executive/bug/coverage summaries, detailed bug reports, and `Page X of Y` footers.
  - **HTML** (`exportReportHtml`): Interactive self-contained HTML with search, severity filter, test status filter, expandable bug cards, screenshot previews, and coverage bars.
  - **Excel `.xlsx`** (`exportReportXlsx`): OOXML workbook with all 11 worksheets (`Summary`, `Test Cases`, `All Bugs`, `Critical Bugs`, `High Severity Bugs`, `Medium Severity Bugs`, `Low Severity Bugs`, `Coverage`, `Performance`, `Untested Features`, `Automation and Environment`).
  - **JSON** (`exportReportJson`): Machine-readable complete report.
- **Report & Issue Backend APIs** ([report-routes.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/reports/report-routes.ts), [routes.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/server/routes.ts)):
  - `GET /api/qa/runs/:runId/summary`, `POST /api/qa/runs/:runId/reports`, `GET /api/qa/issues`, `GET /api/qa/issues/:bugId`, `PATCH /api/qa/issues/:bugId`, `GET /api/qa/issues/:bugId/evidence`, `GET /api/qa/reports`, `GET /api/qa/reports/:reportId/download?format=pdf|html|xlsx|json` with ID/path-traversal validation.

### 3. Generated Synthetic Sample Reports
- `C:/Users/ansaf/.gemini/antigravity/brain/67c28db8-3ff9-4727-a082-620a75cd57cf/scratch/sample-reports/sample-report.pdf`
- `C:/Users/ansaf/.gemini/antigravity/brain/67c28db8-3ff9-4727-a082-620a75cd57cf/scratch/sample-reports/sample-report.html`
- `C:/Users/ansaf/.gemini/antigravity/brain/67c28db8-3ff9-4727-a082-620a75cd57cf/scratch/sample-reports/sample-report.xlsx`
- `C:/Users/ansaf/.gemini/antigravity/brain/67c28db8-3ff9-4727-a082-620a75cd57cf/scratch/sample-reports/sample-report.json`

### 4. Verification Results (Chunk 4)
- `packages/dashboard-server` (`chunk4-bugs-and-reports.test.ts`): **3 passed / 3 total** (synthetic fixtures)
- `packages/dashboard-server` (`tsc --noEmit`): **passed (0 errors)**
- `packages/dashboard-server` (`tsdown.cmd`): **Built cleanly** (`[attw] No problems found`, `[publint] No issues found`)

---

## Chunk 3: Autonomous Exploration, Test Generation, 20 Testing Modules, Ad Testing & Coverage

### 1. Implemented Components
- **Autonomous Application Exploration** ([exploration.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/exploration.ts)):
  - Stable screen fingerprinting (`computeStableScreenId` + `normalizeDynamicScreenText`) strips timestamps, ad copy, prices, and volatile numbers so dynamic content never mints duplicate screens.
  - Classifies 24 UI/app component kinds (`activity`, `screen`, `button`, `clickable`, `menu`, `navigation-drawer`, `tab`, `bottom-navigation`, `input-field`, `dropdown`, `checkbox`, `radio-button`, `switch`, `dialog`, `popup`, `settings`, `splash-screen`, `onboarding-screen`, `permission`, `main-feature`, `scrollable-content`, `back-navigation`, `external-link`, `background-foreground`).
  - Builds a persistent `NavigationGraph` tracking discovered/visited/tested screens, elements, features, navigation paths, failed navigation paths, and unexplored areas.
  - Enforces explicit-test priority (`explicitTestsPending`), configurable budgets (`maxSteps`, `maxScreens`, `maxDurationMs`), `InfiniteLoopGuard`, and unsafe/non-idempotent action skipping.
- **Automatic Test Case Generation** ([test-generator.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/test-generator.ts)):
  - Generates `GeneratedTestCase` suites across 12 scenario types (`positive`, `negative`, `boundary`, `invalid-input`, `empty-input`, `special-characters`, `very-long-input`, `rapid-repeated-interaction`, `navigation-interruption`, `state-persistence`, `permission-denial`, `recovery`).
  - Distinguishes `documented-requirement` vs `inferred` expectations and enforces `evaluateGeneratedTestOutcome` so opening a screen alone never passes a feature test.
- **20 Comprehensive Testing Modules & Performance** ([testing-modules.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/testing-modules.ts)):
  - Defines all 20 modules (`COMPREHENSIVE_TESTING_MODULES`) and `evaluatePerformanceMetrics` (launch time, screen load, action response, CPU, memory, frame jank, crashes, ANRs) against configurable thresholds.
  - Accurately marks unsupported capabilities as `'unsupported'` and restores changed device settings via `restoreSettings` in `finally`.
- **Android Advertisement Testing** ([ad-testing.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/ad-testing.ts)):
  - Supports all 9 ad formats (`app-open`, `splash-interstitial`, `banner`, `native`, `full-screen-native`, `interstitial`, `rewarded`, `onboarding`, `feature-opening`).
  - Strictly enforces `isVerifiedTestAd`: never clicks live ads and marks unverified interactive ad testing as `'blocked'`.
- **Real-Time Coverage & Checkpoint Integration** ([coverage.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/coverage.ts), [checkpoint.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/checkpoint.ts), [shell.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/shell.ts)):
  - Calculates `requestedTestCoverage`, `featureCoverage`, `screenCoverage`, `elementCoverage`, `navigationCoverage`, and `generatedTestCoverage` from actual execution records.
  - Keeps `discoveredCoveragePercent` separate from `knownRequirementsCoverage`, tracks `unexploredFeatures` with reasons, and persists `coverage` in `RunCheckpoint`.

### 2. Modified & Created Files (Chunk 3)
- [packages/runner/src/comprehensive/exploration.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/exploration.ts)
- [packages/runner/src/comprehensive/test-generator.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/test-generator.ts)
- [packages/runner/src/comprehensive/testing-modules.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/testing-modules.ts)
- [packages/runner/src/comprehensive/ad-testing.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/ad-testing.ts)
- [packages/runner/src/comprehensive/coverage.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/coverage.ts)
- [packages/runner/src/comprehensive/checkpoint.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/checkpoint.ts)
- [packages/runner/src/comprehensive/index.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/index.ts)
- [packages/runner/src/index.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/index.ts)
- [packages/runner/src/run/ports.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/ports.ts)
- [packages/runner/src/run/shell.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/run/shell.ts)
- [packages/runner/src/comprehensive/__tests__/comprehensive-chunk3.test.ts](file:///d:/C-QA-Project/agent-qa/packages/runner/src/comprehensive/__tests__/comprehensive-chunk3.test.ts)

### 3. Verification Results (Chunk 3 — Simulated Android UI Fixtures)
- `packages/runner` (`comprehensive-chunk3.test.ts`, `comprehensive-chunk2.test.ts`, `comprehensive-execution.test.ts`, `verdict.test.ts`): **52 passed / 52 total** (simulated Android UI fixtures — no physical Android device attached)
- `packages/core` (`comprehensive-config.test.ts`): **5 passed / 5 total**
- `packages/cli` (`member-run-settings.test.ts`): **11 passed / 11 total**
- `tsc --noEmit` across `packages/runner`, `packages/core`, `packages/cli`: **passed (0 errors)**
- `packages/runner` (`tsdown.cmd`): **Built cleanly** (`[attw] No problems found`, `[publint] No issues found`)

---

## Chunk 4: Centralized Bug Management, Duplicate Detection & Multi-Format QA Reporting

### 1. Database Changes
- Added idempotent, backward-compatible SQLite tables in [schema.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/db/schema.ts) (`QA_BUGS_SCHEMA_SQL`) and ensured on open in [database.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/db/database.ts) (`SCHEMA_VERSION = 3` preserved):
  - `qa_bugs`: primary deduplicated bug records (unique `bug_id`, `signature`, `run_id`, title/description, app/package/version, feature/screen, category, `issue_classification`, `severity`, `priority`, `severity_reason`, preconditions, steps to reproduce, expected/actual, screenshots before/after, screen recording ref, redacted logcat/stack trace, device model, Android version, `occurrence_count`, `recovery_status`, `supporting_evidence_json`, `recommended_action`, `affected_test_ids_json`, `editable_notes`).
  - `qa_bug_occurrences`: per-occurrence evidence and timestamps linked to `qa_bugs(bug_id)`.
  - `qa_reports`: persisted `FinalQaReport` JSON snapshots per run.

### 2. Implemented Features
- **Centralized Bug Manager & Deduplication** ([bug-manager.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/bugs/bug-manager.ts)):
  - Immediate SQLite persistence (`recordBug`) with credential/token/email redaction (`redactSensitiveEvidence`).
  - Explainable, editable `CRITICAL`/`HIGH`/`MEDIUM`/`LOW` severity and independent `P0`/`P1`/`P2`/`P3` priority (`classifySeverityAndPriority`, `updateBug`).
  - Structural duplicate detection (`computeBugSignature`) across `appPackage`, `featureName`, `screenName`, `bugCategory`, normalized error, stack trace signature, failed action, and expected/actual results — never merging unrelated bugs by title alone.
- **Final QA Report Generator** ([qa-report-generator.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/reports/qa-report-generator.ts)):
  - Generates Executive Summary, Test Execution Summary, Bug Summary (separating confirmed bugs, suspected issues, automation failures, and environment issues), Coverage Summary, Detailed Bug Reports, and evidence-based Developer Recommendations for completed, manually-stopped, timed-out, infrastructure-failed, interrupted-resumed, and empty runs.
- **Downloadable Report Formats** ([exporters.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/reports/exporters.ts)):
  - **PDF** (`exportReportPdf`): Multi-page PDF 1.4 with vector severity bar chart, executive/bug/coverage summaries, detailed bug reports, and `Page X of Y` footers.
  - **HTML** (`exportReportHtml`): Interactive self-contained HTML with search, severity filter, test status filter, expandable bug cards, screenshot previews, and coverage bars.
  - **Excel `.xlsx`** (`exportReportXlsx`): OOXML workbook with all 11 worksheets (`Summary`, `Test Cases`, `All Bugs`, `Critical Bugs`, `High Severity Bugs`, `Medium Severity Bugs`, `Low Severity Bugs`, `Coverage`, `Performance`, `Untested Features`, `Automation and Environment`).
  - **JSON** (`exportReportJson`): Machine-readable complete report.
- **Report & Issue Backend APIs** ([report-routes.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/reports/report-routes.ts), [routes.ts](file:///d:/C-QA-Project/agent-qa/packages/dashboard-server/src/server/routes.ts)):
  - `GET /api/qa/runs/:runId/summary`, `POST /api/qa/runs/:runId/reports`, `GET /api/qa/issues`, `GET /api/qa/issues/:bugId`, `PATCH /api/qa/issues/:bugId`, `GET /api/qa/issues/:bugId/evidence`, `GET /api/qa/reports`, `GET /api/qa/reports/:reportId/download?format=pdf|html|xlsx|json` with ID/path-traversal validation.

### 3. Generated Synthetic Sample Reports
- `C:/Users/ansaf/.gemini/antigravity/brain/67c28db8-3ff9-4727-a082-620a75cd57cf/scratch/sample-reports/sample-report.pdf`
- `C:/Users/ansaf/.gemini/antigravity/brain/67c28db8-3ff9-4727-a082-620a75cd57cf/scratch/sample-reports/sample-report.html`
- `C:/Users/ansaf/.gemini/antigravity/brain/67c28db8-3ff9-4727-a082-620a75cd57cf/scratch/sample-reports/sample-report.xlsx`
- `C:/Users/ansaf/.gemini/antigravity/brain/67c28db8-3ff9-4727-a082-620a75cd57cf/scratch/sample-reports/sample-report.json`

### 4. Verification Results (Chunk 4)
- `packages/dashboard-server` (`chunk4-bugs-and-reports.test.ts`): **3 passed / 3 total** (synthetic fixtures)
- `packages/dashboard-server` (`tsc --noEmit`): **passed (0 errors)**
- `packages/dashboard-server` (`tsdown.cmd`): **Built cleanly** (`[attw] No problems found`, `[publint] No issues found`)


---

## Chunk 5 (Final): Dashboard Integration, Execution Controls & E2E Verification

- **Status:** COMPLETED
- **Key Files Created / Modified:**
  - `packages/dashboard-server/src/reports/live-qa-controller.ts` (`LiveQaController`, `RECOMMENDED_COMPREHENSIVE_QA_SETTINGS`, `validateComprehensiveQaSettings`, SSE subscriber stream, start/pause/resume/stop/resume-interrupted/retry-failed/run-remaining controls)
  - `packages/dashboard-server/src/reports/report-routes.ts` & `packages/dashboard-server/src/index.ts` (wired `/api/qa/live/{status,stream,start,pause,resume,stop,resume-interrupted,retry-failed,run-remaining}` and `/api/qa/settings{,/reset}`)
  - `packages/dashboard-ui/src/lib/qa-api.ts` (typed frontend client for Live QA, settings, bugs, and reports)
  - `packages/dashboard-ui/src/pages/live-qa.tsx` (Live QA Testing Dashboard + 9 execution controls + SSE updates)
  - `packages/dashboard-ui/src/pages/bugs.tsx` (Dedicated Bugs Management UI with search, filters, sorting, pagination, and full detail view)
  - `packages/dashboard-ui/src/components/config-manager/comprehensive-qa-section.tsx` ("Comprehensive Android QA" settings UI with validation & reset)
  - `packages/dashboard-ui/src/components/qa-reports-panel.tsx` & `packages/dashboard-ui/src/pages/reports.tsx` (Reports UI with charts & PDF/HTML/XLSX/JSON downloads)
  - `packages/dashboard-ui/src/lib/routes.ts`, `packages/dashboard-ui/src/components/app-sidebar.tsx`, `packages/dashboard-ui/src/app.tsx`, `packages/dashboard-ui/src/pages/config.tsx`
  - `packages/dashboard-server/src/__tests__/chunk5-e2e-integration.test.ts` (10-test controlled E2E scenario)
  - `COMPREHENSIVE_QA_GUIDE.md`
- **Verification Results:**
  - `packages/dashboard-server`: `chunk4-bugs-and-reports.test.ts` (3/3) + `chunk5-e2e-integration.test.ts` (1/1) passed; `tsc --noEmit` passed; `tsdown` build passed.
  - `packages/dashboard-ui`: `tsc --noEmit` passed; `vite build` passed.
  - `packages/core`: `comprehensive-config.test.ts` (5/5) passed.
  - `packages/runner`: `comprehensive-execution.test.ts` (7/7), `comprehensive-chunk2.test.ts` (11/11), `comprehensive-chunk3.test.ts` (8/8), `verdict.test.ts` (26/26) passed.
  - `packages/cli`: `member-run-settings.test.ts` (11/11) passed.
  - Live server (`http://localhost:3470`) verified via HTTP requests for `/`, `/api/qa/live/status`, `/api/qa/settings`, `/api/qa/issues`, and `/api/qa/reports`.
- **Hardware-Dependent Limitations:**
  - No physical Android device or live Appium server was attached during verification; crash recovery, Appium reconnection, and E2E flows were verified using controlled simulations.
