import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  RefreshCw,
  Search,
} from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { EmptyState } from "@/components/empty-state"
import { TableSkeleton } from "@/components/page-skeleton"
import {
  fetchPlainEnglishReports,
  type PlainEnglishIssue,
  type PlainEnglishIssueType,
  type PlainEnglishRunReport,
  type PlainEnglishTestStatus,
} from "@/lib/qa-api"
import { QaReportsPanel } from "@/components/qa-reports-panel"
import { usePageTitle } from "@/hooks/use-page-title"

type ReportFilter = "all" | "app-issues" | "setup-problem" | "no-issues"

const REPORT_FILTERS: Array<{ value: ReportFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "app-issues", label: "App Issues" },
  { value: "setup-problem", label: "Setup problem" },
  { value: "no-issues", label: "No Issues" },
]

const ISSUE_BADGE_CLASSES: Record<PlainEnglishIssueType, string> = {
  "Setup problem": "bg-amber-500/15 text-amber-400 border-amber-500/30",
  Crash: "bg-red-500/15 text-red-400 border-red-500/30",
  "Button/Toggle": "bg-rose-500/15 text-rose-400 border-rose-500/30",
  Popup: "bg-purple-500/15 text-purple-400 border-purple-500/30",
  Dropdown: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  Display: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
  Slow: "bg-orange-500/15 text-orange-400 border-orange-500/30",
  Other: "bg-muted text-muted-foreground border-border",
}

function formatTime(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function formatTestStatus(status: PlainEnglishTestStatus): string {
  if (status === "passed") return "passed"
  if (status === "failed") return "failed"
  if (status === "could_not_check") return "could not check"
  return "did not run"
}

function testStatusClass(status: PlainEnglishTestStatus): string {
  if (status === "passed") return "text-emerald-400"
  if (status === "failed") return "text-red-400"
  if (status === "could_not_check") return "text-sky-400"
  return "text-amber-400"
}

function allTestsDidNotRun(report: PlainEnglishRunReport): boolean {
  return report.tests.length > 0 && report.tests.every((t) => t.status === "did_not_run")
}

function displayRunStatus(report: PlainEnglishRunReport): {
  label: string
  className: string
} {
  if (allTestsDidNotRun(report)) {
    return {
      label: "Did not run",
      className: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    }
  }
  if (report.status === "passed" || report.status === "healed") {
    return {
      label: "Passed",
      className: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    }
  }
  if (report.status === "failed" || report.status === "timeout") {
    return {
      label: "Failed",
      className: "bg-red-500/15 text-red-400 border-red-500/30",
    }
  }
  if (report.status === "cancelled") {
    return {
      label: "Cancelled",
      className: "bg-muted text-muted-foreground border-border",
    }
  }
  return {
    label: report.status,
    className: "bg-muted text-muted-foreground border-border",
  }
}

function issueBodyText(issue: PlainEnglishIssue): string {
  const prefix = `${issue.type}:`
  const trimmed = issue.summary.trim()
  if (trimmed.toLowerCase().startsWith(prefix.toLowerCase())) {
    return trimmed.slice(prefix.length).trim()
  }
  return trimmed
}

function formatIssueLine(issue: PlainEnglishIssue): string {
  return `- ${issue.type}: ${issueBodyText(issue)}`
}

function formatReportForCopy(report: PlainEnglishRunReport): string {
  const statusInfo = displayRunStatus(report)
  const dateLabel = formatTime(report.endedAt ?? report.startedAt)
  const pages = report.pagesChecked ?? []
  const lines: string[] = [
    `${report.appName} — ${dateLabel} — ${statusInfo.label}`,
    "",
  ]

  if (pages.length > 0) {
    lines.push("Pages checked:", ...pages.map((p) => `- ${p}`), "")
  }

  lines.push(
    "Tests performed:",
    ...report.tests.map((test) =>
      `- ${test.name}: ${formatTestStatus(test.status)}${test.reason ? ` (${test.reason})` : ""}`,
    ),
    "",
    "Issues found:",
  )

  if (allTestsDidNotRun(report)) {
    lines.push("- Test did not run")
    for (const issue of report.issues) {
      lines.push(formatIssueLine(issue))
    }
  } else if (report.issues.length === 0) {
    lines.push("- No issues found")
  } else {
    for (const issue of report.issues) {
      lines.push(formatIssueLine(issue))
    }
  }

  return lines.join("\n")
}

export default function ReportsPage() {
  usePageTitle("Reports")
  const [reports, setReports] = useState<PlainEnglishRunReport[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [platform, setPlatform] = useState<string>("all")
  const [reportFilter, setReportFilter] = useState<ReportFilter>("all")
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [techOpenIds, setTechOpenIds] = useState<Record<string, boolean>>({})
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [copiedAll, setCopiedAll] = useState(false)

  const loadReports = useCallback(async () => {
    setIsLoading(true)
    try {
      const data = await fetchPlainEnglishReports(100)
      setReports(data)
    } catch {
      toast.error("Failed to load reports")
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadReports()
  }, [loadReports])

  const platforms = useMemo(() => {
    const set = new Set<string>()
    for (const r of reports) {
      if (r.platform) set.add(r.platform.toLowerCase())
    }
    return Array.from(set).sort()
  }, [reports])

  const filterCounts = useMemo(() => {
    const counts: Record<ReportFilter, number> = {
      all: reports.length,
      "app-issues": 0,
      "setup-problem": 0,
      "no-issues": 0,
    }
    for (const r of reports) {
      const hasAppIssue = r.issues.some((i) => !i.isSetupProblem)
      const hasSetupIssue = r.issues.some((i) => i.isSetupProblem)
      if (hasAppIssue) counts["app-issues"] += 1
      if (hasSetupIssue) counts["setup-problem"] += 1
      if (!allTestsDidNotRun(r) && r.issues.length === 0) counts["no-issues"] += 1
    }
    return counts
  }, [reports])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return reports.filter((r) => {
      if (reportFilter === "app-issues" && !r.issues.some((i) => !i.isSetupProblem)) {
        return false
      }
      if (reportFilter === "setup-problem" && !r.issues.some((i) => i.isSetupProblem)) {
        return false
      }
      if (reportFilter === "no-issues" && (allTestsDidNotRun(r) || r.issues.length > 0)) {
        return false
      }
      if (platform !== "all" && (r.platform ?? "").toLowerCase() !== platform) {
        return false
      }
      if (!q) return true
      return (
        r.appName.toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q) ||
        (r.platform ?? "").toLowerCase().includes(q) ||
        r.tests.some((t) => t.name.toLowerCase().includes(q)) ||
        r.issues.some(
          (i) =>
            i.summary.toLowerCase().includes(q) ||
            i.type.toLowerCase().includes(q),
        )
      )
    })
  }, [reports, search, platform, reportFilter])

  const toggleExpanded = (runId: string) => {
    setExpandedIds((prev) => ({ ...prev, [runId]: !prev[runId] }))
  }

  const toggleTechDetails = (runId: string) => {
    setTechOpenIds((prev) => ({ ...prev, [runId]: !prev[runId] }))
  }

  const copySingleReport = async (report: PlainEnglishRunReport) => {
    try {
      await navigator.clipboard.writeText(formatReportForCopy(report))
      setCopiedId(report.runId)
      toast.success("Copied report")
      setTimeout(() => setCopiedId((prev) => (prev === report.runId ? null : prev)), 1500)
    } catch {
      toast.error("Could not copy to clipboard")
    }
  }

  const copyAllBugs = async () => {
    if (filtered.length === 0) return
    const withIssues = filtered.filter((r) => r.issues.length > 0 || allTestsDidNotRun(r))
    const targets = withIssues.length > 0 ? withIssues : filtered
    const text = targets.map((r) => formatReportForCopy(r)).join("\n\n---\n\n")
    try {
      await navigator.clipboard.writeText(text)
      setCopiedAll(true)
      toast.success(`Copied ${targets.length} report${targets.length === 1 ? "" : "s"}`)
      setTimeout(() => setCopiedAll(false), 1500)
    } catch {
      toast.error("Could not copy to clipboard")
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">
      <QaReportsPanel />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Bug className="size-5 text-red-400" />
          <h1 className="text-lg font-semibold tracking-tight">Bug Reports</h1>
          <Badge variant="secondary" className="font-mono text-xs">
            {filtered.length}
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void copyAllBugs()}
            disabled={filtered.length === 0}
          >
            {copiedAll ? <Check className="mr-1.5 size-3.5 text-emerald-500" /> : <Copy className="mr-1.5 size-3.5" />}
            Copy All Bugs
          </Button>
          <Button variant="outline" size="sm" onClick={() => void loadReports()} disabled={isLoading}>
            <RefreshCw className={`mr-1.5 size-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by app, test name, or issue..."
            className="h-8 pl-8 text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {REPORT_FILTERS.map((filter) => (
            <Button
              key={filter.value}
              variant={reportFilter === filter.value ? "secondary" : "ghost"}
              size="sm"
              className="h-8 px-2.5 text-xs gap-1.5"
              onClick={() => setReportFilter(filter.value)}
            >
              <span>{filter.label}</span>
              <span className="font-mono text-[10px] opacity-70">{filterCounts[filter.value]}</span>
            </Button>
          ))}
        </div>

        {platforms.length > 0 && (
          <div className="flex items-center gap-1">
            <Button
              variant={platform === "all" ? "secondary" : "ghost"}
              size="sm"
              className="h-8 px-2.5 text-xs"
              onClick={() => setPlatform("all")}
            >
              All Platforms
            </Button>
            {platforms.map((p) => (
              <Button
                key={p}
                variant={platform === p ? "secondary" : "ghost"}
                size="sm"
                className="h-8 px-2.5 text-xs capitalize"
                onClick={() => setPlatform(p)}
              >
                {p}
              </Button>
            ))}
          </div>
        )}
      </div>

      {isLoading ? (
        <TableSkeleton />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Bug}
          title={reports.length === 0 ? "No reports yet" : "No matching reports"}
          description={
            reports.length === 0
              ? "Plain-English reports from test runs will appear here automatically."
              : "Try clearing the search, type, or platform filter."
          }
        />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((report) => {
            const isExpanded = !!expandedIds[report.runId]
            const isTechOpen = !!techOpenIds[report.runId]
            const isCopied = copiedId === report.runId
            const statusInfo = displayRunStatus(report)
            const didNotRun = allTestsDidNotRun(report)
            const techIssues = report.issues.filter((i) => i.technicalError.trim().length > 0)

            return (
              <article
                key={report.runId}
                data-bug-report-row
                className="rounded-md border border-border/60 bg-card/40 overflow-hidden"
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  onClick={() => toggleExpanded(report.runId)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      toggleExpanded(report.runId)
                    }
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-3 text-left hover:bg-muted/20 transition-colors"
                >
                  <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
                    <h2 className="m-0 text-sm font-semibold tracking-tight truncate">
                      {report.appName}
                    </h2>
                    <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${statusInfo.className}`}>
                      {statusInfo.label}
                    </Badge>
                    {report.platform && (
                      <Badge variant="outline" className="text-[10px] px-1.5 py-0 capitalize">
                        {report.platform}
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {formatTime(report.endedAt ?? report.startedAt)}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      title="Copy report"
                      onClick={(e) => {
                        e.stopPropagation()
                        void copySingleReport(report)
                      }}
                    >
                      {isCopied ? (
                        <Check className="size-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="size-3.5 text-muted-foreground" />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={isExpanded ? "Collapse report" : "Expand report"}
                      aria-expanded={isExpanded}
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleExpanded(report.runId)
                      }}
                    >
                      {isExpanded ? (
                        <ChevronDown className="size-4 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="size-4 text-muted-foreground" />
                      )}
                    </Button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-border/60 bg-muted/10 px-4 py-3.5 space-y-4">
                    {(report.pagesChecked ?? []).length > 0 && (
                      <section>
                        <h3 className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          Pages checked
                        </h3>
                        <ul className="mt-1.5 mb-0 flex flex-wrap gap-1.5 list-none p-0">
                          {(report.pagesChecked ?? []).map((page) => (
                            <li
                              key={`${report.runId}:p:${page}`}
                              className="rounded border border-border/60 bg-background/60 px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                            >
                              {page}
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}

                    <section>
                      <h3 className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Tests performed
                      </h3>
                      <ul className="mt-1.5 mb-0 list-disc pl-5 space-y-1 text-sm">
                        {report.tests.map((test) => (
                          <li key={`${report.runId}:t:${test.testIndex}`}>
                            <span>{test.name}</span>{" "}
                            <span className={`font-medium ${testStatusClass(test.status)}`}>
                              — {formatTestStatus(test.status)}
                            </span>
                            {test.reason && (
                              <span className="text-xs text-muted-foreground"> ({test.reason})</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>

                    <section>
                      <h3 className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Issues found
                      </h3>
                      {didNotRun ? (
                        <div className="mt-1.5 space-y-1.5">
                          <p className="m-0 text-sm font-medium text-amber-400">
                            Test did not run
                          </p>
                          {report.issues.length > 0 && (
                            <ul className="m-0 list-disc pl-5 space-y-1.5 text-sm">
                              {report.issues.map((issue) => (
                                <li key={issue.id} data-bug-report-message>
                                  <Badge
                                    variant="outline"
                                    className={`mr-2 text-[10px] px-1.5 py-0 align-middle ${ISSUE_BADGE_CLASSES[issue.type]}`}
                                  >
                                    {issue.type}
                                  </Badge>
                                  <span>{issueBodyText(issue)}</span>
                              {issue.page && (
                                <span className="ml-1.5 text-xs text-muted-foreground font-mono">
                                  ({issue.page})
                                </span>
                              )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ) : report.issues.length === 0 ? (
                        <p className="m-0 mt-1.5 text-sm text-emerald-400">
                          No issues found
                        </p>
                      ) : (
                        <ul className="mt-1.5 mb-0 list-disc pl-5 space-y-1.5 text-sm">
                          {report.issues.map((issue) => (
                            <li key={issue.id} data-bug-report-message>
                              <Badge
                                variant="outline"
                                className={`mr-2 text-[10px] px-1.5 py-0 align-middle ${ISSUE_BADGE_CLASSES[issue.type]}`}
                              >
                                {issue.type}
                              </Badge>
                              <span>{issueBodyText(issue)}</span>
                              {issue.page && (
                                <span className="ml-1.5 text-xs text-muted-foreground font-mono">
                                  ({issue.page})
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>

                    {techIssues.length > 0 && (
                      <section className="pt-1">
                        <button
                          type="button"
                          onClick={() => toggleTechDetails(report.runId)}
                          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                        >
                          {isTechOpen ? (
                            <ChevronDown className="size-3.5" />
                          ) : (
                            <ChevronRight className="size-3.5" />
                          )}
                          Technical details
                        </button>
                        {isTechOpen && (
                          <div className="mt-2 space-y-2">
                            {techIssues.map((issue) => (
                              <pre
                                key={`${issue.id}:tech`}
                                data-technical-error
                                className="m-0 max-h-40 overflow-auto rounded border border-border/40 bg-background/80 p-2 font-mono text-[11px] text-muted-foreground whitespace-pre-wrap break-words"
                              >
                                {issue.technicalError}
                              </pre>
                            ))}
                          </div>
                        )}
                      </section>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
