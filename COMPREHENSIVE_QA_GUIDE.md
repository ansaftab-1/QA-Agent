# Comprehensive Android QA Guide (`agent-qa`)

This guide covers installation, configuration, execution, bug inspection, report downloads, and troubleshooting for the **Comprehensive Android QA** system in `agent-qa`.

---

## 1. Installation & Required Dependencies

- **Node.js**: `>= 24` (verified on `v26.15.1`)
- **Package Manager**: `pnpm` (monorepo workspace)
- **Key Backend Dependencies**:
  - `pdfkit` (PDF report generation)
  - `exceljs` (multi-sheet `.xlsx` report generation)
  - `better-sqlite3` / SQLite (`runs.db` storage for runs, `qa_bugs`, `qa_bug_occurrences`, `qa_reports`)
  - `@vostride/agent-qa-appium-runtime`, `@vostride/agent-qa-android` (Android / Appium control)
- **Install & Build**:
  ```powershell
  pnpm install
  ```
  To build individual packages on Windows:
  ```powershell
  cd packages/dashboard-server; .\node_modules\.bin\tsdown.cmd
  cd packages/dashboard-ui; node ../../node_modules/vite/bin/vite.js build
  ```

---

## 2. Android Device Connection & Appium Setup

1. Enable **USB Debugging** on your Android device or start an Android Virtual Device (AVD).
2. Verify ADB sees the device:
   ```powershell
   adb devices
   ```
3. Start an Appium 2.x server (with `uiautomator2` driver installed):
   ```powershell
   appium --port 4723
   ```
4. Configure your target device in `agent-qa.config.yaml` under `registry.devices`.
5. **Note on Test Ads**: Interactive advertisement testing (`ad-testing.ts`) only clicks ads when `isTestAd` / test-ad markers are verified. Live production ads are never clicked and are recorded as `blocked`.

---

## 3. Starting the Project Locally

Start the local dashboard server using the workspace CLI build:
```powershell
node packages/cli/dist/cli.js dashboard
```
- **Dashboard URL**: `http://localhost:3470`
- **Live QA View**: `http://localhost:3470/live-qa`
- **Bugs Management**: `http://localhost:3470/bugs`
- **Reports & Downloads**: `http://localhost:3470/reports`
- **Comprehensive Android QA Settings**: `http://localhost:3470/config/runs`

*(Note: `npx agent-qa` may resolve an older global/registry version if installed; use `node packages/cli/dist/cli.js dashboard` to run the local workspace build.)*

---

## 4. Enabling Comprehensive Mode & Recommended Configuration

1. Open `http://localhost:3470/config/runs` and scroll to **Comprehensive Android QA**, or edit `agent-qa.config.yaml`:
   ```yaml
   comprehensive:
     enabled: true
     continueOnFailure: true
     autoRecovery: true
     maxActionsPerStep: 100
     maxPlannerCallsPerStep: 100
     previousStepsContext: 15
     maxRecoveryRetries: 3
     stepTimeoutMs: 1800000        # 30 minutes
     testTimeoutMs: 10800000       # 180 minutes
     runTimeoutMs: 28800000        # 8 hours
     screenshotOnFailure: true
     autoCheckpoint: true
     autoBugReport: true
   ```
2. **Recommended Dashboard Defaults** (persisted via `PUT /api/qa/settings` and resettable via `POST /api/qa/settings/reset`):
   - **General**: Comprehensive mode ON, Continue on failure ON, Automatic recovery ON, Autonomous exploration ON, Automatic bug detection ON, Duplicate bug detection ON, Automatic checkpoint saving ON, Automatic report generation ON.
   - **Planner**: Max actions/step `100`, Max planner calls/step `100`, Previous steps context `15`, Max recovery retries `3`.
   - **Timeouts**: Step `30m`, Test `180m`, Navigation `2m`, Overall run `8h`.
   - **Screenshots & Evidence**: Vision support ON when supported, Largest screenshot `512k`, Longest edge `1080px`, Screenshot on failure ON, Logcat ON, Performance monitoring ON.
   - **Testing Modules**: Individual toggles for Functional, UI, Negative, Boundary, Accessibility, Performance, Stability, Advertisement, Permission, Network, Screen Rotation, Exploratory, and Memory Monitoring.

---

## 5. Running, Pausing, Resuming & Stopping Full-App Testing

- **From CLI**:
  ```powershell
  node packages/cli/dist/cli.js run --suite <suite-name>
  ```
- **From Dashboard (`http://localhost:3470/live-qa`)**:
  - **Start Comprehensive Testing**: Launches a monitored session (`POST /api/qa/live/start`), preventing duplicate starts.
  - **Pause / Resume**: Pauses execution while preserving state (`POST /api/qa/live/pause`, `POST /api/qa/live/resume`).
  - **Stop Testing**: Preserves all discovered bugs and immediately finalizes an accurate partial report (`POST /api/qa/live/stop`).
  - **Resume Interrupted Run / Retry Failed / Run Remaining**: Resumes from durable JSON checkpoints (`POST /api/qa/live/resume-interrupted`, `retry-failed`, `run-remaining`).

---

## 6. Inspecting Bugs & Downloading Reports

- **Bugs Dashboard (`http://localhost:3470/bugs`)**:
  - Filter by severity (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`), category (`confirmed_bug`, `suspected_bug`, `automation_failure`, `environment_failure`, `configuration_failure`, `ai_model_failure`), feature, or search text; sort and paginate.
  - Click any bug to inspect full description, expected vs. actual result, reproduction steps, before/after screenshots, Logcat, stack trace, device metadata, recovery history, and recommended developer actions.
- **Reports (`http://localhost:3470/reports`)**:
  - View historical sessions, test execution breakdowns, severity distribution, and coverage metrics.
  - Download **PDF** (`.pdf`), **HTML** (`.html`), **Excel** (`.xlsx` with 11 worksheets), and **JSON** (`.json`) via `/api/qa/reports/:reportId/download?format=pdf|html|xlsx|json`.

---

## 7. Evidence Storage Locations

- **SQLite Database**: `.agent-qa/runs.db` (tables `qa_bugs`, `qa_bug_occurrences`, `qa_reports`).
- **Checkpoints & Evidence**: `.agent-qa/runs/<runId>/` (durable atomic checkpoint JSONs, redacted evidence bundles, and screenshots).
- **Dashboard Settings**: Stored alongside `runs.db` as `comprehensive-qa-settings.json`.

---

## 8. Troubleshooting & Known Limitations

- **Port 3470 already in use**: Stop the existing Node process listening on `3470` before restarting `node packages/cli/dist/cli.js dashboard`.
- **Windows `turbo` memory/paging errors (`os error 1450` / `errno=1455`)**: Build or test packages individually instead of running high-concurrency `turbo` across all packages at once.
- **Video/Screen Recording**: Video recording was explicitly removed from the codebase per user request; screenshot frames, Logcat, UI hierarchy, and structured evidence remain active.
- **Hardware-Dependent Checks**: In environments without a connected physical Android device or running Appium server, crash recovery, Appium reconnection, ad-testing, rotation, and sensor/hardware checks are verified via controlled simulations rather than live device execution.
