const MAX_ERROR_LENGTH = 110

function extractJsonMessage(raw: string): string | null {
  try {
    const data: unknown = JSON.parse(raw)
    if (typeof data === "object" && data !== null) {
      for (const key of ["message", "error", "reason", "detail"] as const) {
        const value = (data as Record<string, unknown>)[key]
        if (typeof value === "string" && value.trim()) {
          return value.trim()
        }
      }
    }
    return "The action failed."
  } catch {
    return null
  }
}

function conciseLine(text: string, maxLength = MAX_ERROR_LENGTH): string {
  const normalized = text.replace(/\s+/g, " ").trim()
  if (!normalized) return ""

  // Strictly 1 to-the-point sentence.
  const firstSentence = (normalized.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/)?.[0] ?? normalized).trim()
  const out = firstSentence.split(/\s*,\s*(?:including|so |which |because )/i)[0].trim() || firstSentence

  if (out.length <= maxLength) return out

  const cut = out.slice(0, maxLength - 1)
  const lastSpace = cut.lastIndexOf(" ")
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`
}

export function resultMessage(error: string): string {
  const plain = error.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").trim()
  if (!plain) return ""

  // Preserve multi-step collected bug lists (one concise line per failed step).
  const multiStepLines = plain.split(/\r?\n/).filter((line) => /^Step \d+\s*\("/.test(line.trim()))
  if (multiStepLines.length > 1) {
    return multiStepLines.map((line) => conciseLine(line, MAX_ERROR_LENGTH)).join("\n")
  }

  const unwrapped = plain
    .replace(/^Step \d+\/\d+ "[\s\S]*?" failed:\s*/i, "")
    .replace(/^(?:Planner signaled step failure|Step declared infeasible|Step failed|Verification failed|Framework error):\s*/i, "")
    .replace(/^The active predicate is not fully established:\s*/i, "")
    .trim()

  if (/^[{[]/.test(unwrapped)) {
    const extracted = extractJsonMessage(unwrapped)
    if (extracted !== null) {
      return extracted === "The action failed." ? extracted : resultMessage(extracted)
    }
  }

  const assertion = /^Claim "[\s\S]*?" judged false:\s*([\s\S]*?)(?:\s+— re-observe the screen|$)/.exec(unwrapped)
  const timeout = /^(locator\.\w+): Timeout (\d+ms) exceeded/.exec(unwrapped)
  let message = assertion?.[1] ?? unwrapped

  if (timeout) {
    const blocker = unwrapped.match(/\bid="([^"]+)"[^>]*>.*intercepts pointer events/)?.[1]
    if (unwrapped.includes("intercepts pointer events")) {
      message = blocker ? `Click blocked by ${blocker}.` : "Click blocked by another element."
    } else if (unwrapped.includes("did not find some options")) {
      message = "The requested dropdown option was not found."
    } else {
      message = `${timeout[1]} timed out after ${timeout[2]}.`
    }
  }

  message = message
    .split(/\s+Call log:|\r?\n| — (?:Unverified|Not met|Inconclusive):|\s+Agent reasoning:|\s+Attempted action:/i)[0]
    .trim()

  if (/^[{[]/.test(message)) {
    const extracted = extractJsonMessage(message)
    if (extracted !== null) {
      return extracted === "The action failed." ? extracted : resultMessage(extracted)
    }
  }

  return conciseLine(message)
}
