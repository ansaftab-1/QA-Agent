// Pure: StepResult[] to the failure summary string.
import type { StepResult } from '../result.js'

function cleanBugLine(text: string): string {
  const plain = text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .trim()
    .replace(/^Step \d+\/\d+ "[\s\S]*?" failed:\s*/i, '')
    .replace(/^(?:Planner signaled step failure|Step declared infeasible|Step failed|Verification failed|Framework error):\s*/i, '')
    .replace(/^The active predicate is not fully established:\s*/i, '')
    .split(/\s+Call log:|\r?\n| — (?:Unverified|Not met|Inconclusive):|\s+Agent reasoning:|\s+Attempted action:/i)[0]
    .replace(/\s+/g, ' ')
    .trim()

  const firstSentence = (plain.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/)?.[0] ?? plain).trim()
  const out = firstSentence.split(/\s*,\s*(?:including|so |which |because )/i)[0].trim() || firstSentence

  if (out.length <= 110) return out
  const cut = out.slice(0, 109)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > 66 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`
}

export function generateFailureSummary(steps: StepResult[]): string {
  const failedSteps = steps.filter(s => s.status === 'failed')
  if (failedSteps.length === 0) return ''

  if (failedSteps.length === 1) {
    const firstFailed = failedSteps[0]
    const raw = firstFailed.error || firstFailed.trace?.error || 'Unknown error'
    return cleanBugLine(raw)
  }

  return failedSteps
    .map(step => {
      const stepIndex = steps.indexOf(step) + 1
      const raw = step.error || step.trace?.error || 'Unknown error'
      return `Step ${stepIndex} ("${step.name}"): ${cleanBugLine(raw)}`
    })
    .join('\n')
}
