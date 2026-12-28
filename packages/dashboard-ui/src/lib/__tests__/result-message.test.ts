import { describe, expect, it } from "vitest"

import { resultMessage } from "../result-message"

describe("resultMessage", () => {
  it("keeps strictly one concise to-the-point line for any infeasible error", () => {
    expect(
      resultMessage(
        'Step declared infeasible: No product-search input or control is present on this catalog page, including at the inspected page bottom. — Unverified: "Test product search using valid," (The record shows only scrolling.)',
      ),
    ).toBe("No product-search input or control is present on this catalog page")

    expect(
      resultMessage(
        'Step 1/1 "Test product search using valid, invalid and empty inputs, where available." failed: Step declared infeasible: No product-search control is available on this page, so valid, invalid, and empty search inputs cannot be tested. — Unverified: "Test product search..." (The record shows cookie dismissal...)',
      ),
    ).toBe("No product-search control is available on this page")
  })

  it("reduces multi-sentence paragraphs to strictly 1 line", () => {
    const paragraph =
      "Step failed: The checkout button remained disabled after filling the form. Clicking it triggered no request. The cart total also did not update."
    const result = resultMessage(paragraph)
    expect(result).toBe("The checkout button remained disabled after filling the form.")
    expect(result.length).toBeLessThanOrEqual(110)
  })

  it("strips runner wrappers and Not met suffixes from any step error", () => {
    expect(
      resultMessage(
        'Step declared infeasible: Export button is disabled. — Not met: "Export the report" (The Export button is disabled)',
      ),
    ).toBe("Export button is disabled.")
  })

  it("extracts concise message from raw JSON errors", () => {
    expect(resultMessage('{"status":500,"error":"Internal Server Error","message":"Payment gateway rejected card token"}')).toBe(
      "Payment gateway rejected card token",
    )
  })

  it("strips internal predicate jargon and caps to 1 line", () => {
    const raw =
      'Step failed: The active predicate is not fully established: recorded navigation proves responses for two Next controls and Done, but does not establish a complete inventory of onboarding buttons. Completion has repeatedly been rejected for that missing evidence. — Unverified: "Test all buttons"'
    const result = resultMessage(raw)
    expect(result.length).toBeLessThanOrEqual(110)
    expect(result).not.toContain("Unverified")
    expect(result).not.toContain("active predicate")
  })

  it("leaves plain short failure summaries untouched", () => {
    expect(resultMessage("no pay button")).toBe("no pay button")
  })
})
