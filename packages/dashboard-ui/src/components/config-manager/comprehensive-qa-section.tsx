import { useEffect, useState } from "react"
import { RotateCcw, Save } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import {
  fetchComprehensiveQaSettings,
  resetComprehensiveQaSettings,
  saveComprehensiveQaSettings,
  type ComprehensiveQaSettings,
} from "@/lib/qa-api"

export function ComprehensiveQaSection() {
  const [settings, setSettings] = useState<ComprehensiveQaSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void fetchComprehensiveQaSettings()
      .then(setSettings)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load settings"))
  }, [])

  if (!settings) {
    return <div className="text-sm text-muted-foreground">Loading Comprehensive Android QA settings...</div>
  }

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    try {
      const res = await saveComprehensiveQaSettings(settings)
      if (!res.ok) {
        setError(res.error ?? "Invalid configuration")
        toast.error(res.error ?? "Invalid configuration")
      } else if (res.settings) {
        setSettings(res.settings)
        toast.success("Comprehensive Android QA settings saved")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed")
    } finally {
      setSaving(false)
    }
  }

  const handleReset = async () => {
    setSaving(true)
    setError(null)
    try {
      const defaults = await resetComprehensiveQaSettings()
      setSettings(defaults)
      toast.success("Reset to recommended defaults")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset failed")
    } finally {
      setSaving(false)
    }
  }

  const toggleBool = (key: keyof ComprehensiveQaSettings) =>
    setSettings((s) => (s ? { ...s, [key]: !s[key] } : s))

  const toggleModule = (mod: keyof ComprehensiveQaSettings["modules"]) =>
    setSettings((s) => (s ? { ...s, modules: { ...s.modules, [mod]: !s.modules[mod] } } : s))

  return (
    <div className="space-y-6 rounded-lg border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">Comprehensive Android QA</h3>
          <p className="text-xs text-muted-foreground">
            Configure autonomous continuous testing, recovery retries, planner limits, evidence capture, and testing modules.
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={saving} onClick={() => void handleReset()}>
            <RotateCcw className="size-3.5 mr-1" /> Reset to Recommended Defaults
          </Button>
          <Button size="sm" disabled={saving} onClick={() => void handleSave()}>
            <Save className="size-3.5 mr-1" /> Save Settings
          </Button>
        </div>
      </div>

      {error && <div className="rounded border border-destructive/50 bg-destructive/10 p-2 text-xs text-destructive">{error}</div>}

      {/* General Settings */}
      <div className="space-y-3">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">General Settings</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ["comprehensiveMode", "Comprehensive testing mode"],
              ["continueOnFailure", "Continue on failure"],
              ["autoRecovery", "Automatic recovery"],
              ["autonomousExploration", "Autonomous exploration"],
              ["autoBugDetection", "Automatic bug detection"],
              ["duplicateBugDetection", "Duplicate bug detection"],
              ["autoCheckpoint", "Automatic checkpoint saving"],
              ["autoReportGeneration", "Automatic report generation"],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="flex items-center justify-between rounded border p-2.5">
              <Label className="text-xs">{label}</Label>
              <Switch checked={Boolean(settings[key])} onCheckedChange={() => toggleBool(key)} />
            </div>
          ))}
        </div>
      </div>

      {/* Planner & Timeout Settings */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Planner Settings</h4>
          <div className="space-y-2">
            <div><Label className="text-xs">Maximum actions per step</Label><Input type="number" value={settings.maxActionsPerStep} onChange={(e) => setSettings({ ...settings, maxActionsPerStep: Number(e.target.value) })} /></div>
            <div><Label className="text-xs">Maximum planner calls per step</Label><Input type="number" value={settings.maxPlannerCallsPerStep} onChange={(e) => setSettings({ ...settings, maxPlannerCallsPerStep: Number(e.target.value) })} /></div>
            <div><Label className="text-xs">Previous steps context</Label><Input type="number" value={settings.previousStepsContext} onChange={(e) => setSettings({ ...settings, previousStepsContext: Number(e.target.value) })} /></div>
            <div><Label className="text-xs">Maximum recovery retries</Label><Input type="number" value={settings.maxRecoveryRetries} onChange={(e) => setSettings({ ...settings, maxRecoveryRetries: Number(e.target.value) })} /></div>
          </div>
        </div>
        <div className="space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Timeout Settings</h4>
          <div className="space-y-2">
            <div><Label className="text-xs">Step timeout</Label><Input value={settings.stepTimeout} onChange={(e) => setSettings({ ...settings, stepTimeout: e.target.value })} /></div>
            <div><Label className="text-xs">Test timeout</Label><Input value={settings.testTimeout} onChange={(e) => setSettings({ ...settings, testTimeout: e.target.value })} /></div>
            <div><Label className="text-xs">Navigation timeout</Label><Input value={settings.navigationTimeout} onChange={(e) => setSettings({ ...settings, navigationTimeout: e.target.value })} /></div>
            <div><Label className="text-xs">Overall run timeout</Label><Input value={settings.runTimeout} onChange={(e) => setSettings({ ...settings, runTimeout: e.target.value })} /></div>
          </div>
        </div>
      </div>

      {/* Screenshot & Evidence Settings */}
      <div className="space-y-3">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Screenshot & Evidence Settings</h4>
        <div className="grid gap-3 sm:grid-cols-3">
          <div><Label className="text-xs">Largest screenshot</Label><Input value={settings.largestScreenshot} onChange={(e) => setSettings({ ...settings, largestScreenshot: e.target.value })} /></div>
          <div><Label className="text-xs">Longest screenshot edge (px)</Label><Input type="number" value={settings.longestScreenshotEdge} onChange={(e) => setSettings({ ...settings, longestScreenshotEdge: Number(e.target.value) })} /></div>
          <div className="flex items-center justify-between rounded border p-2.5"><Label className="text-xs">Vision support</Label><Switch checked={settings.visionSupport} onCheckedChange={() => toggleBool("visionSupport")} /></div>
          <div className="flex items-center justify-between rounded border p-2.5"><Label className="text-xs">Screenshot on failure</Label><Switch checked={settings.screenshotOnFailure} onCheckedChange={() => toggleBool("screenshotOnFailure")} /></div>
          <div className="flex items-center justify-between rounded border p-2.5"><Label className="text-xs">Screenshot before action</Label><Switch checked={settings.screenshotBeforeAction} onCheckedChange={() => toggleBool("screenshotBeforeAction")} /></div>
          <div className="flex items-center justify-between rounded border p-2.5"><Label className="text-xs">Logcat collection</Label><Switch checked={settings.logcatCollection} onCheckedChange={() => toggleBool("logcatCollection")} /></div>
          <div className="flex items-center justify-between rounded border p-2.5"><Label className="text-xs">Performance monitoring</Label><Switch checked={settings.performanceMonitoring} onCheckedChange={() => toggleBool("performanceMonitoring")} /></div>
        </div>
      </div>

      {/* Testing Module Settings */}
      <div className="space-y-3">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Testing Module Settings</h4>
        <div className="grid gap-2 sm:grid-cols-3">
          {(Object.keys(settings.modules) as Array<keyof ComprehensiveQaSettings["modules"]>).map((mod) => (
            <div key={mod} className="flex items-center justify-between rounded border p-2.5">
              <Label className="text-xs capitalize">{mod.replace(/([A-Z])/g, " $1")}</Label>
              <Switch checked={settings.modules[mod]} onCheckedChange={() => toggleModule(mod)} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
