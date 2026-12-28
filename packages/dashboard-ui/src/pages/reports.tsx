import { useCallback, useEffect, useMemo, useState } from "react"
import { Link } from "react-router"
import { Bug, Check, Copy, ExternalLink, RefreshCw, Search } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { EmptyState } from "@/components/empty-state"
import { TableSkeleton } from "@/components/page-skeleton"
import { fetchRunDetail, fetchRuns, type RunRow } from "@/lib/api"
import { resultMessage } from "@/lib/result-message"
import { routes } from "@/lib/routes"
import { QaReportsPanel } from "@/components/qa-reports-panel"
import { usePageTitle } from "@/hooks/use-page-title"

interface DynamicBugItem {
  id: string
  runId: string
  testName: string
  stepLabel: string | null
  bug: string
  status: string
  platform: string | null
  targetName: string | null
  timestamp: string | null
}

function formatTime(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function extractBugsFromRun(run: RunRow, detail: Awaited<ReturnType<typeof fetchRunDetail>> | null): DynamicBugItem[] {
  const timestamp = run.endedAt ?? run.startedAt ?? run.createdAt
  const items: DynamicBugItem[] = []

  if (detail) {
    const memberByIndex = new Map(detail.members.map((m) => [m.testIndex, m]))
    const failedSteps = detail.steps.filter((s) => s.status === "failed" || Boolean(s.error))

    for (const step of failedSteps) {
      const member = memberByIndex.get(step.testIndex)
      const testName = member?.name?.trim() || run.name
      const rawError = step.error || member?.failureSummary || run.failureSummary || run.errorLog || ""
      const bug = resultMessage(rawError)
      if (!bug) continue

      items.push({
        id: `${run.id}:${step.testIndex}:${step.stepIndex}`,
        runId: run.id,
        testName,
        stepLabel: step.stepText
          ? `Step ${step.stepIndex + 1}: ${step.stepText}`
          : `Step ${step.stepIndex + 1}`,
        bug,
        status: run.status,
        platform: run.platform,
        targetName: run.targetName ?? null,
        timestamp,
      })
    }

    if (items.length === 0) {
      for (const member of detail.members) {
        if (member.outcome !== "failed" && member.outcome !== "timeout" && !member.failureSummary) continue
        const rawError = member.failureSummary || run.failureSummary || run.errorLog || ""
        const bug = resultMessage(rawError)
        if (!bug) continue

        items.push({
          id: `${run.id}:m:${member.testIndex}`,
          runId: run.id,
          testName: member.name?.trim() || run.name,
          stepLabel: null,
          bug,
          status: member.outcome ?? run.status,
          platform: run.platform,
          targetName: run.targetName ?? null,
          timestamp,
        })
      }
    }
  }

  if (items.length === 0) {
    const rawError = run.failureSummary || run.errorLog || ""
    const bug = resultMessage(rawError)
    if (bug) {
      items.push({
        id: run.id,
        runId: run.id,
        testName: run.name,
        stepLabel: null,
        bug,
        status: run.status,
        platform: run.platform,
        targetName: run.targetName ?? null,
        timestamp,
      })
    }
  }

  return items
}

export default function ReportsPage() {
  usePageTitle("Reports")
  const [bugs, setBugs] = useState<DynamicBugItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [platform, setPlatform] = useState<string>("all")
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [copiedAll, setCopiedAll] = useState(false)

  const loadBugs = useCallback(async () => {
    setIsLoading(true)
    try {
      const data = await fetchRuns({
        statuses: ["failed", "timeout"],
        limit: 100,
      })

      const details = await Promise.allSettled(
        data.runs.map((run) => fetchRunDetail(run.id)),
      )

      const collected: DynamicBugItem[] = []
      data.runs.forEach((run, index) => {
        const res = details[index]
        const detail = res?.status === "fulfilled" ? res.value : null
        collected.push(...extractBugsFromRun(run, detail))
      })

      setBugs(collected)
    } catch {
      toast.error("Failed to load bug reports")
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadBugs()
  }, [loadBugs])

  const platforms = useMemo(() => {
    const set = new Set<string>()
    for (const item of bugs) {
      if (item.platform) set.add(item.platform.toLowerCase())
    }
    return Array.from(set).sort()
  }, [bugs])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return bugs.filter((item) => {
      if (platform !== "all" && (item.platform ?? "").toLowerCase() !== platform) {
        return false
      }
      if (!q) return true
      return (
        item.testName.toLowerCase().includes(q) ||
        item.bug.toLowerCase().includes(q) ||
        (item.stepLabel ?? "").toLowerCase().includes(q) ||
        (item.targetName ?? "").toLowerCase().includes(q)
      )
    })
  }, [bugs, search, platform])

  const copyBug = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500)
    } catch {
      toast.error("Could not copy to clipboard")
    }
  }

  const copyAllBugs = async () => {
    if (filtered.length === 0) return
    const text = filtered
      .map((item, idx) =>
        `${idx + 1}. [${item.testName}${item.stepLabel ? ` — ${item.stepLabel}` : ""}] ${item.bug}`,
      )
      .join("\n")
    try {
      await navigator.clipboard.writeText(text)
      setCopiedAll(true)
      toast.success(`Copied ${filtered.length} bug${filtered.length === 1 ? "" : "s"}`)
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
          <Button variant="outline" size="sm" onClick={() => void loadBugs()} disabled={isLoading}>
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
            placeholder="Filter by test name, step, bug, or target..."
            className="h-8 pl-8 text-sm"
          />
        </div>
        {platforms.length > 0 && (
          <div className="flex items-center gap-1">
            <Button
              variant={platform === "all" ? "secondary" : "ghost"}
              size="sm"
              className="h-8 px-2.5 text-xs"
              onClick={() => setPlatform("all")}
            >
              All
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
          title={bugs.length === 0 ? "No bugs reported yet" : "No matching bugs"}
          description={
            bugs.length === 0
              ? "Real bugs discovered during failed test runs will appear here automatically."
              : "Try clearing the search or platform filter."
          }
        />
      ) : (
        <div className="rounded-md border border-border/60 overflow-hidden">
          <div className="divide-y divide-border/60">
            {filtered.map((item) => {
              const isCopied = copiedId === item.id
              return (
                <div
                  key={item.id}
                  data-bug-report-row
                  className="flex items-start justify-between gap-4 px-4 py-3 hover:bg-muted/20 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={routes.runDetail(item.runId)}
                        className="font-medium text-sm hover:underline truncate"
                      >
                        {item.testName}
                      </Link>
                      <Badge variant="destructive" className="text-[10px] px-1.5 py-0 uppercase">
                        {item.status}
                      </Badge>
                      {item.platform && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 capitalize">
                          {item.platform}
                        </Badge>
                      )}
                      {item.targetName && (
                        <span className="text-xs text-muted-foreground font-mono">
                          {item.targetName}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {formatTime(item.timestamp)}
                      </span>
                    </div>
                    {item.stepLabel && (
                      <p className="m-0 text-xs text-muted-foreground truncate">
                        {item.stepLabel}
                      </p>
                    )}
                    <p
                      data-bug-report-message
                      className="m-0 text-sm text-red-400 whitespace-pre-line break-words"
                    >
                      {item.bug}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      title="Copy bug"
                      onClick={() => void copyBug(item.id, `[${item.testName}] ${item.bug}`)}
                    >
                      {isCopied ? (
                        <Check className="size-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="size-3.5 text-muted-foreground" />
                      )}
                    </Button>
                    <Button variant="ghost" size="icon" className="size-7" asChild title="Open run">
                      <Link to={routes.runDetail(item.runId)}>
                        <ExternalLink className="size-3.5 text-muted-foreground" />
                      </Link>
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
