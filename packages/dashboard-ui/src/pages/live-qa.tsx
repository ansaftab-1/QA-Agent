import { useCallback, useEffect, useState } from "react"
import { Activity, Download, FileText, Pause, Play, RotateCcw, Square, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { usePageTitle } from "@/hooks/use-page-title"
import {
  controlLiveQa,
  fetchLiveQaStatus,
  generateQaReport,
  qaReportDownloadUrl,
  type LiveQaStatusSnapshot,
} from "@/lib/qa-api"

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return h > 0 ? `${h}h ${m}m ${s}s` : m > 0 ? `${m}m ${s}s` : `${s}s`
}

export default function LiveQaPage() {
  usePageTitle("Live QA")
  const [snapshot, setSnapshot] = useState<LiveQaStatusSnapshot | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setSnapshot(await fetchLiveQaStatus())
    } catch {
      // handled on stream/retry
    }
  }, [])

  useEffect(() => {
    void refresh()
    const es = new EventSource("/api/qa/live/stream")
    es.onmessage = (event) => {
      try {
        setSnapshot(JSON.parse(event.data) as LiveQaStatusSnapshot)
      } catch {
        // ignore malformed frame
      }
    }
    const timer = setInterval(() => void refresh(), 5000)
    return () => {
      es.close()
      clearInterval(timer)
    }
  }, [refresh])

  const handleControl = async (
    action: "start" | "pause" | "resume" | "stop" | "resume-interrupted" | "retry-failed" | "run-remaining",
  ) => {
    if (busyAction) return
    setBusyAction(action)
    try {
      const res = await controlLiveQa(action)
      if (!res.ok) {
        toast.error(res.error ?? `Action ${action} could not be completed`)
      } else {
        if (res.status) setSnapshot(res.status)
        toast.success(`Executed: ${action}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Request failed")
    } finally {
      setBusyAction(null)
    }
  }

  const handleGenerateReport = async () => {
    if (busyAction || !snapshot?.runId) return
    setBusyAction("generate-report")
    try {
      const rep = await generateQaReport(snapshot.runId)
      toast.success(`Generated report ${rep.reportId}`)
      await refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate report")
    } finally {
      setBusyAction(null)
    }
  }

  const s = snapshot
  const screenshotUrl =
    s?.runId && s.liveScreenshotRef
      ? `/api/runs/${encodeURIComponent(s.runId)}/artifacts/${encodeURIComponent(s.liveScreenshotRef.replace(/^decision-screenshot:/, ""))}`
      : null

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
            <Activity className="size-5 text-primary" />
            Live Comprehensive Android QA
          </h1>
          <p className="text-sm text-muted-foreground">
            Real-time execution telemetry, coverage, bug counts, and safe execution controls backed by actual run records.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline">{s?.status?.toUpperCase() ?? "LOADING"}</Badge>
          {s?.runId && <Badge variant="secondary">{s.runId}</Badge>}
        </div>
      </div>

      {/* Execution Controls */}
      <div className="flex flex-wrap gap-2 rounded-lg border bg-card p-3">
        <Button size="sm" disabled={!!busyAction || s?.status === "running"} onClick={() => void handleControl("start")}>
          <Play className="size-3.5 mr-1" /> Start Comprehensive Testing
        </Button>
        <Button size="sm" variant="outline" disabled={!!busyAction || s?.status !== "running"} onClick={() => void handleControl("pause")}>
          <Pause className="size-3.5 mr-1" /> Pause Testing
        </Button>
        <Button size="sm" variant="outline" disabled={!!busyAction || (s?.status !== "paused" && s?.status !== "stopped")} onClick={() => void handleControl("resume")}>
          <Play className="size-3.5 mr-1" /> Resume Testing
        </Button>
        <Button size="sm" variant="destructive" disabled={!!busyAction || (s?.status !== "running" && s?.status !== "paused")} onClick={() => void handleControl("stop")}>
          <Square className="size-3.5 mr-1" /> Stop Testing
        </Button>
        <Button size="sm" variant="secondary" disabled={!!busyAction} onClick={() => void handleControl("resume-interrupted")}>
          <RotateCcw className="size-3.5 mr-1" /> Resume Interrupted Run
        </Button>
        <Button size="sm" variant="secondary" disabled={!!busyAction} onClick={() => void handleControl("retry-failed")}>
          <RefreshCw className="size-3.5 mr-1" /> Retry Failed Tests
        </Button>
        <Button size="sm" variant="secondary" disabled={!!busyAction} onClick={() => void handleControl("run-remaining")}>
          Run Remaining Tests
        </Button>
        <Button size="sm" variant="outline" disabled={!!busyAction || !s?.runId} onClick={() => void handleGenerateReport()}>
          <FileText className="size-3.5 mr-1" /> Generate Report
        </Button>
        {s?.lastReportId && (
          <Button size="sm" variant="outline" asChild>
            <a href={qaReportDownloadUrl(s.lastReportId, "pdf")} download>
              <Download className="size-3.5 mr-1" /> Download Report (PDF)
            </a>
          </Button>
        )}
      </div>

      {/* App & Device Header */}
      <div className="grid gap-4 md:grid-cols-4">
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs text-muted-foreground">Application</div>
          <div className="text-base font-medium">{s?.appName ?? "—"}</div>
          <div className="text-xs text-muted-foreground">Version: {s?.appVersion ?? "unknown"}</div>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs text-muted-foreground">Connected Device</div>
          <div className="text-base font-medium">{s?.deviceModel ?? "—"}</div>
          <div className="text-xs text-muted-foreground">Android: {s?.androidVersion ?? "unknown"}</div>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs text-muted-foreground">Execution Progress</div>
          <div className="text-base font-medium">{s?.progressPercent ?? 0}%</div>
          <div className="mt-1.5 h-2 w-full rounded-full bg-muted overflow-hidden">
            <div className="h-full bg-primary transition-all" style={{ width: `${s?.progressPercent ?? 0}%` }} />
          </div>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs text-muted-foreground">Timing</div>
          <div className="text-base font-medium">Elapsed: {formatDuration(s?.elapsedMs ?? 0)}</div>
          <div className="text-xs text-muted-foreground">Budget left: {formatDuration(s?.remainingBudgetMs ?? 0)}</div>
        </div>
      </div>

      {/* Test Counts, Bug Counts, Coverage & Live State */}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-lg border bg-card p-4 space-y-2">
          <h2 className="text-sm font-semibold">Test Execution</h2>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div>Planned: <strong>{s?.totalPlanned ?? 0}</strong></div>
            <div>Completed: <strong>{s?.completed ?? 0}</strong></div>
            <div>Remaining: <strong>{s?.remaining ?? 0}</strong></div>
            <div className="text-emerald-500">Passed: <strong>{s?.passed ?? 0}</strong></div>
            <div className="text-red-500">Failed: <strong>{s?.failed ?? 0}</strong></div>
            <div className="text-amber-500">Blocked: <strong>{s?.blocked ?? 0}</strong></div>
          </div>
        </div>

        <div className="rounded-lg border bg-card p-4 space-y-2">
          <h2 className="text-sm font-semibold">Bugs & Reliability</h2>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div>Total Bugs: <strong>{s?.totalBugs ?? 0}</strong></div>
            <div className="text-red-500">Critical: <strong>{s?.criticalBugs ?? 0}</strong></div>
            <div className="text-orange-500">High: <strong>{s?.highBugs ?? 0}</strong></div>
            <div className="text-amber-500">Medium: <strong>{s?.mediumBugs ?? 0}</strong></div>
            <div className="text-blue-500">Low: <strong>{s?.lowBugs ?? 0}</strong></div>
            <div>Recoveries: <strong>{s?.recoveryAttempts ?? 0}</strong></div>
            <div>Crashes: <strong>{s?.crashCount ?? 0}</strong></div>
            <div>ANRs: <strong>{s?.anrCount ?? 0}</strong></div>
          </div>
        </div>

        <div className="rounded-lg border bg-card p-4 space-y-2">
          <h2 className="text-sm font-semibold">Coverage</h2>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div>Screens: <strong>{s?.screenCoveragePercent ?? 0}%</strong></div>
            <div>Features: <strong>{s?.featureCoveragePercent ?? 0}%</strong></div>
            <div>Elements: <strong>{s?.elementCoveragePercent ?? 0}%</strong></div>
          </div>
          <div className="pt-2 text-xs text-muted-foreground space-y-0.5">
            <div>Screen: {s?.currentScreen ?? "—"}</div>
            <div>Feature: {s?.currentFeature ?? "—"}</div>
            <div>Test: {s?.currentTestCase ?? "—"}</div>
            <div>Step: {s?.currentStep ?? "—"}</div>
            <div>AI Action: {s?.currentAiAction ?? "—"}</div>
          </div>
        </div>
      </div>

      {/* Live Device Screenshot */}
      <div className="rounded-lg border bg-card p-4">
        <h2 className="text-sm font-semibold mb-2">Live Android Device Screenshot</h2>
        {screenshotUrl ? (
          <img src={screenshotUrl} alt="Live Android Device Screenshot" className="max-h-96 rounded border object-contain" />
        ) : (
          <p className="text-xs text-muted-foreground">No live screenshot captured for the current session yet.</p>
        )}
      </div>
    </div>
  )
}
