import { useCallback, useEffect, useState } from "react"
import { Download, FileSpreadsheet, FileText, RefreshCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { fetchQaReports, qaReportDownloadUrl, type FinalQaReportSummary } from "@/lib/qa-api"

export function QaReportsPanel() {
  const [reports, setReports] = useState<FinalQaReportSummary[]>([])
  const [selected, setSelected] = useState<FinalQaReportSummary | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const list = await fetchQaReports()
      setReports(list)
      if (!selected && list.length > 0) setSelected(list[0]!)
    } catch {
      // keep empty state
    } finally {
      setLoading(false)
    }
  }, [selected])

  useEffect(() => {
    void load()
  }, [])

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Comprehensive QA Reports & Downloads</h2>
          <p className="text-xs text-muted-foreground">
            Open historical QA sessions, inspect coverage & severity charts, and download PDF, HTML, Excel, or JSON reports.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className="size-3.5 mr-1" /> Refresh Reports
        </Button>
      </div>

      {reports.length === 0 ? (
        <p className="text-xs text-muted-foreground">No generated QA reports yet. Generate one from Live QA or a finished run.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-2">
            {reports.map((r) => (
              <div
                key={r.reportId}
                onClick={() => setSelected(r)}
                className={`rounded border p-2.5 cursor-pointer text-xs ${selected?.reportId === r.reportId ? "border-primary bg-primary/5" : "hover:bg-muted/40"}`}
              >
                <div className="flex items-center justify-between font-medium">
                  <span>{r.executiveSummary.appName}</span>
                  <Badge variant={r.executiveSummary.verdict === "passed" ? "secondary" : "destructive"}>
                    {r.executiveSummary.verdict}
                  </Badge>
                </div>
                <div className="text-muted-foreground mt-1 font-mono">{r.runId}</div>
                <div className="text-muted-foreground mt-0.5">
                  Pass: {r.testExecutionSummary.passPercentage}% | Bugs: {r.bugSummary.totalUniqueConfirmedBugs}
                </div>
              </div>
            ))}
          </div>

          {selected && (
            <div className="lg:col-span-2 space-y-4 rounded border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">{selected.reportId} — {selected.executiveSummary.appName}</h3>
                  <p className="text-xs text-muted-foreground">
                    Status: {selected.executiveSummary.completionStatus} | Device: {selected.executiveSummary.deviceInfo}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" asChild>
                    <a href={qaReportDownloadUrl(selected.reportId, "pdf")} download><Download className="size-3.5 mr-1" /> PDF</a>
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href={qaReportDownloadUrl(selected.reportId, "html")} download><FileText className="size-3.5 mr-1" /> HTML</a>
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href={qaReportDownloadUrl(selected.reportId, "xlsx")} download><FileSpreadsheet className="size-3.5 mr-1" /> Excel</a>
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href={qaReportDownloadUrl(selected.reportId, "json")} download><Download className="size-3.5 mr-1" /> JSON</a>
                  </Button>
                </div>
              </div>

              {/* Coverage & Severity Bars */}
              <div className="grid gap-3 sm:grid-cols-2 text-xs">
                <div className="space-y-1.5 rounded border p-2.5">
                  <div className="font-semibold">Coverage</div>
                  <div>Screens: {selected.coverageSummary.screenCoveragePercent}%</div>
                  <div className="h-1.5 rounded bg-muted overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${selected.coverageSummary.screenCoveragePercent}%` }} /></div>
                  <div>Features: {selected.coverageSummary.featureCoveragePercent}%</div>
                  <div className="h-1.5 rounded bg-muted overflow-hidden"><div className="h-full bg-blue-500" style={{ width: `${selected.coverageSummary.featureCoveragePercent}%` }} /></div>
                </div>
                <div className="space-y-1 rounded border p-2.5">
                  <div className="font-semibold">Severity Distribution</div>
                  <div>CRITICAL: <strong>{selected.bugSummary.criticalBugs}</strong> | HIGH: <strong>{selected.bugSummary.highBugs}</strong></div>
                  <div>MEDIUM: <strong>{selected.bugSummary.mediumBugs}</strong> | LOW: <strong>{selected.bugSummary.lowBugs}</strong></div>
                  <div>Suspected: <strong>{selected.bugSummary.totalSuspectedIssues}</strong></div>
                </div>
              </div>

              {/* Failed Tests & Untested Features */}
              {selected.testCases.some((tc) => tc.status !== "passed") && (
                <div className="text-xs space-y-1">
                  <div className="font-semibold">Non-Passing Test Cases</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {selected.testCases.filter((tc) => tc.status !== "passed").map((tc) => (
                      <li key={tc.testCaseId}>[{tc.status}] {tc.name}{tc.error ? `: ${tc.error}` : ""}</li>
                    ))}
                  </ul>
                </div>
              )}

              {selected.coverageSummary.remainingUntestedFeatures.length > 0 && (
                <div className="text-xs space-y-1">
                  <div className="font-semibold">Untested Features</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {selected.coverageSummary.remainingUntestedFeatures.map((u, idx) => (
                      <li key={idx}>{u.feature} — {u.reason}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
