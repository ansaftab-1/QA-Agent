import { useCallback, useEffect, useMemo, useState } from "react"
import { Bug, RefreshCw, Search, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { usePageTitle } from "@/hooks/use-page-title"
import { fetchQaIssues, type QaBugRecord } from "@/lib/qa-api"

const PAGE_SIZE = 10

export default function BugsPage() {
  usePageTitle("Bugs")
  const [bugs, setBugs] = useState<QaBugRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [severityFilter, setSeverityFilter] = useState("ALL")
  const [categoryFilter, setCategoryFilter] = useState("ALL")
  const [featureFilter, setFeatureFilter] = useState("ALL")
  const [sortBy, setSortBy] = useState<"newest" | "severity" | "occurrences">("newest")
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<QaBugRecord | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setBugs(await fetchQaIssues())
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const categories = useMemo(() => [...new Set(bugs.map((b) => b.bugCategory))], [bugs])
  const features = useMemo(() => [...new Set(bugs.map((b) => b.featureName).filter(Boolean) as string[])], [bugs])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const sevRank: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }
    return bugs
      .filter((b) => {
        if (severityFilter !== "ALL" && b.severity !== severityFilter) return false
        if (categoryFilter !== "ALL" && b.bugCategory !== categoryFilter) return false
        if (featureFilter !== "ALL" && b.featureName !== featureFilter) return false
        if (q && !`${b.bugId} ${b.title} ${b.featureName ?? ""} ${b.actualResult}`.toLowerCase().includes(q)) {
          return false
        }
        return true
      })
      .sort((a, b) => {
        if (sortBy === "severity") return (sevRank[a.severity] ?? 9) - (sevRank[b.severity] ?? 9)
        if (sortBy === "occurrences") return b.occurrenceCount - a.occurrenceCount
        return b.timestamp.localeCompare(a.timestamp)
      })
  }, [bugs, search, severityFilter, categoryFilter, featureFilter, sortBy])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const pageItems = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  return (
    <div className="space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
            <Bug className="size-5 text-red-500" />
            Bug Management
          </h1>
          <p className="text-sm text-muted-foreground">
            Confirmed application bugs, suspected issues, and infrastructure/automation failures.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className="size-3.5 mr-1" /> Refresh
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="size-4 absolute left-2.5 top-2.5 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search bug ID, title, feature..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
        </div>
        <Select value={severityFilter} onValueChange={(v) => { setSeverityFilter(v); setPage(1) }}>
          <SelectTrigger className="w-[140px]"><SelectValue placeholder="Severity" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Severities</SelectItem>
            <SelectItem value="CRITICAL">CRITICAL</SelectItem>
            <SelectItem value="HIGH">HIGH</SelectItem>
            <SelectItem value="MEDIUM">MEDIUM</SelectItem>
            <SelectItem value="LOW">LOW</SelectItem>
          </SelectContent>
        </Select>
        <Select value={categoryFilter} onValueChange={(v) => { setCategoryFilter(v); setPage(1) }}>
          <SelectTrigger className="w-[160px]"><SelectValue placeholder="Category" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Categories</SelectItem>
            {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={featureFilter} onValueChange={(v) => { setFeatureFilter(v); setPage(1) }}>
          <SelectTrigger className="w-[150px]"><SelectValue placeholder="Feature" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Features</SelectItem>
            {features.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={sortBy} onValueChange={(v) => setSortBy(v as typeof sortBy)}>
          <SelectTrigger className="w-[150px]"><SelectValue placeholder="Sort" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="newest">Newest First</SelectItem>
            <SelectItem value="severity">By Severity</SelectItem>
            <SelectItem value="occurrences">Most Occurrences</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Table */}
      <div className="rounded-lg border overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="p-2.5 text-left">Bug ID</th>
              <th className="p-2.5 text-left">Title</th>
              <th className="p-2.5 text-left">Classification</th>
              <th className="p-2.5 text-left">Feature</th>
              <th className="p-2.5 text-left">Severity</th>
              <th className="p-2.5 text-left">Priority</th>
              <th className="p-2.5 text-left">Category</th>
              <th className="p-2.5 text-left">Occurrences</th>
              <th className="p-2.5 text-left">Repro</th>
              <th className="p-2.5 text-left">Detected</th>
            </tr>
          </thead>
          <tbody>
            {pageItems.length === 0 ? (
              <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">No bugs match the current filters.</td></tr>
            ) : (
              pageItems.map((b) => (
                <tr key={b.bugId} className="border-t hover:bg-muted/30 cursor-pointer" onClick={() => setSelected(b)}>
                  <td className="p-2.5 font-mono text-xs">{b.bugId}</td>
                  <td className="p-2.5 font-medium">{b.title}</td>
                  <td className="p-2.5"><Badge variant="outline">{b.issueClassification}</Badge></td>
                  <td className="p-2.5">{b.featureName ?? "—"}</td>
                  <td className="p-2.5"><Badge variant={b.severity === "CRITICAL" || b.severity === "HIGH" ? "destructive" : "secondary"}>{b.severity}</Badge></td>
                  <td className="p-2.5">{b.priority}</td>
                  <td className="p-2.5">{b.bugCategory}</td>
                  <td className="p-2.5">{b.occurrenceCount}</td>
                  <td className="p-2.5">{b.reproductionStatus}</td>
                  <td className="p-2.5 text-xs text-muted-foreground">{new Date(b.timestamp).toLocaleString()}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Showing {pageItems.length} of {filtered.length} issues</span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</Button>
          <span>Page {page} / {totalPages}</span>
          <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      </div>

      {/* Detail Modal / Panel */}
      {selected && (
        <div className="rounded-lg border bg-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">{selected.bugId}: {selected.title}</h2>
            <Button size="icon-sm" variant="ghost" onClick={() => setSelected(null)}><X className="size-4" /></Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge>{selected.issueClassification}</Badge>
            <Badge variant="destructive">{selected.severity}</Badge>
            <Badge variant="outline">{selected.priority}</Badge>
            <Badge variant="secondary">Occurrences: {selected.occurrenceCount}</Badge>
          </div>
          <p className="text-sm"><strong>Description:</strong> {selected.description}</p>
          <p className="text-sm"><strong>Expected Result:</strong> {selected.expectedResult ?? "—"}</p>
          <p className="text-sm"><strong>Actual Result:</strong> {selected.actualResult}</p>
          <p className="text-sm"><strong>Steps to Reproduce:</strong> {selected.stepsToReproduce.join(" -> ") || "—"}</p>
          <p className="text-sm"><strong>Device:</strong> {selected.deviceModel ?? "—"} (Android {selected.androidVersion ?? "—"}) | <strong>Recovery:</strong> {selected.recoveryStatus}</p>
          <p className="text-sm"><strong>Recommended Developer Action:</strong> {selected.recommendedAction}</p>
          {(selected.screenshotBefore || selected.screenshotAfter) && (
            <div className="text-xs text-muted-foreground">
              Screenshots: Before={selected.screenshotBefore ?? "none"} | After={selected.screenshotAfter ?? "none"}
            </div>
          )}
          {selected.androidLogcat && (
            <div>
              <div className="text-xs font-semibold mb-1">Android Logcat</div>
              <pre className="rounded bg-muted p-2 text-xs overflow-x-auto">{selected.androidLogcat}</pre>
            </div>
          )}
          {selected.stackTrace && (
            <div>
              <div className="text-xs font-semibold mb-1">Stack Trace</div>
              <pre className="rounded bg-muted p-2 text-xs overflow-x-auto">{selected.stackTrace}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
