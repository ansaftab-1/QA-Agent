import { deflateRawSync } from 'node:zlib'
import type { BugRecord } from '../bugs/bug-manager.js'
import type { FinalQaReport } from './qa-report-generator.js'

export type ReportExportFormat = 'pdf' | 'html' | 'xlsx' | 'json'

function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function escapeXml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

// ---- 1. JSON Exporter ------------------------------------------------------
export function exportReportJson(report: FinalQaReport): Buffer {
  return Buffer.from(JSON.stringify(report, null, 2), 'utf8')
}

// ---- 2. Interactive HTML Exporter ------------------------------------------
export function exportReportHtml(report: FinalQaReport): Buffer {
  const allAppBugs = [...report.confirmedBugs, ...report.suspectedIssues]
  const bugCards = allAppBugs
    .map(
      (b) => `<details class="bug-card" data-severity="${escapeHtml(b.severity)}" data-search="${escapeHtml(`${b.bugId} ${b.title} ${b.description} ${b.featureName ?? ''} ${b.actualResult}`.toLowerCase())}">
        <summary>
          <span class="badge sev-${escapeHtml(b.severity)}">${escapeHtml(b.severity)}</span>
          <span class="badge">${escapeHtml(b.priority)}</span>
          <span class="badge">${escapeHtml(b.issueClassification)}</span>
          <strong>${escapeHtml(b.bugId)}</strong>: ${escapeHtml(b.title)}
          <span class="occ">(${b.occurrenceCount}x)</span>
        </summary>
        <div class="bug-body">
          <p><strong>Description:</strong> ${escapeHtml(b.description)}</p>
          <p><strong>Feature / Screen:</strong> ${escapeHtml(b.featureName ?? 'N/A')} / ${escapeHtml(b.screenName ?? 'N/A')}</p>
          <p><strong>Expected:</strong> ${escapeHtml(b.expectedResult ?? 'N/A')}</p>
          <p><strong>Actual:</strong> ${escapeHtml(b.actualResult)}</p>
          <p><strong>Recovery:</strong> ${escapeHtml(b.recoveryStatus)} | <strong>Device:</strong> ${escapeHtml(b.deviceModel ?? 'N/A')} (Android ${escapeHtml(b.androidVersion ?? 'N/A')})</p>
          <p><strong>Recommendation:</strong> ${escapeHtml(b.recommendedAction)}</p>
          ${b.screenshotBefore || b.screenshotAfter ? `<div class="shots">${b.screenshotBefore ? `<span class="shot-preview">Before: ${escapeHtml(b.screenshotBefore)}</span>` : ''}${b.screenshotAfter ? `<span class="shot-preview">After: ${escapeHtml(b.screenshotAfter)}</span>` : ''}</div>` : ''}
          ${b.stackTrace ? `<pre>${escapeHtml(b.stackTrace)}</pre>` : ''}
        </div>
      </details>`,
    )
    .join('\n')

  const testRows = report.testCases
    .map(
      (tc) => `<tr class="tc-row" data-status="${escapeHtml(tc.status)}">
        <td>${escapeHtml(tc.testCaseId)}</td>
        <td>${escapeHtml(tc.name)}</td>
        <td>${escapeHtml(tc.featureName ?? '')}</td>
        <td><span class="badge">${escapeHtml(tc.status)}</span></td>
        <td>${tc.durationMs}ms</td>
        <td>${escapeHtml(tc.error ?? '')}</td>
      </tr>`,
    )
    .join('\n')

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>QA Report - ${escapeHtml(report.runId)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 24px; background: #0f172a; color: #e2e8f0; }
  h1, h2 { color: #f8fafc; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 12px; }
  .controls { display: flex; gap: 10px; flex-wrap: wrap; margin: 16px 0; }
  input, select { background: #1e293b; color: #f8fafc; border: 1px solid #475569; border-radius: 6px; padding: 6px 10px; }
  .bug-card { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 10px; margin-bottom: 8px; }
  .badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 12px; background: #334155; margin-right: 4px; }
  .sev-CRITICAL { background: #991b1b; } .sev-HIGH { background: #9a3412; } .sev-MEDIUM { background: #854d0e; } .sev-LOW { background: #1e40af; }
  .bar-wrap { background: #334155; height: 12px; border-radius: 6px; overflow: hidden; margin-top: 6px; }
  .bar-fill { background: #22c55e; height: 100%; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { border: 1px solid #334155; padding: 8px; text-align: left; font-size: 13px; }
  pre { background: #020617; padding: 8px; border-radius: 6px; overflow-x: auto; }
  .shot-preview { display: inline-block; background: #0f172a; border: 1px solid #475569; padding: 4px 8px; border-radius: 4px; margin-right: 8px; font-size: 12px; }
</style>
</head>
<body>
  <h1>QA Execution Report: ${escapeHtml(report.executiveSummary.appName)} (${escapeHtml(report.runId)})</h1>
  <div class="grid">
    <div class="card"><div>Verdict</div><strong>${escapeHtml(report.executiveSummary.verdict.toUpperCase())}</strong></div>
    <div class="card"><div>Pass Rate</div><strong>${report.testExecutionSummary.passPercentage}% (${report.testExecutionSummary.passed}/${report.testExecutionSummary.totalExecuted})</strong></div>
    <div class="card"><div>Confirmed Bugs</div><strong>${report.bugSummary.totalUniqueConfirmedBugs}</strong></div>
    <div class="card"><div>Suspected Issues</div><strong>${report.bugSummary.totalSuspectedIssues}</strong></div>
    <div class="card"><div>Feature Coverage</div><strong>${report.coverageSummary.featureCoveragePercent}%</strong><div class="bar-wrap"><div class="bar-fill" style="width:${report.coverageSummary.featureCoveragePercent}%"></div></div></div>
    <div class="card"><div>Screen Coverage</div><strong>${report.coverageSummary.screenCoveragePercent}%</strong><div class="bar-wrap"><div class="bar-fill" style="width:${report.coverageSummary.screenCoveragePercent}%"></div></div></div>
  </div>
  <h2>Bug Reports</h2>
  <div class="controls">
    <input id="bugSearch" type="search" placeholder="Search bugs..." oninput="filterBugs()" />
    <select id="sevFilter" onchange="filterBugs()">
      <option value="">All Severities</option>
      <option value="CRITICAL">CRITICAL</option>
      <option value="HIGH">HIGH</option>
      <option value="MEDIUM">MEDIUM</option>
      <option value="LOW">LOW</option>
    </select>
  </div>
  <div id="bugsList">${bugCards || '<p>No application bugs detected.</p>'}</div>
  <h2>Test Cases</h2>
  <div class="controls">
    <select id="statusFilter" onchange="filterTests()">
      <option value="">All Statuses</option>
      <option value="passed">passed</option>
      <option value="failed">failed</option>
      <option value="blocked">blocked</option>
      <option value="skipped">skipped</option>
      <option value="untested">untested</option>
      <option value="cancelled">cancelled</option>
      <option value="timeout">timeout</option>
    </select>
  </div>
  <table>
    <thead><tr><th>ID</th><th>Name</th><th>Feature</th><th>Status</th><th>Duration</th><th>Error</th></tr></thead>
    <tbody>${testRows}</tbody>
  </table>
  <h2>Developer Recommendations</h2>
  <ul>${report.developerRecommendations.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>
<script>
function filterBugs() {
  var q = document.getElementById('bugSearch').value.toLowerCase();
  var sev = document.getElementById('sevFilter').value;
  document.querySelectorAll('.bug-card').forEach(function(el) {
    var okQ = !q || el.getAttribute('data-search').indexOf(q) !== -1;
    var okS = !sev || el.getAttribute('data-severity') === sev;
    el.style.display = (okQ && okS) ? '' : 'none';
  });
}
function filterTests() {
  var st = document.getElementById('statusFilter').value;
  document.querySelectorAll('.tc-row').forEach(function(el) {
    el.style.display = (!st || el.getAttribute('data-status') === st) ? '' : 'none';
  });
}
</script>
</body>
</html>`
  return Buffer.from(html, 'utf8')
}

// ---- 3. Excel (.xlsx) OOXML Exporter (11 Required Worksheets) --------------
function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function createZipBuffer(entries: ReadonlyArray<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const compressed = deflateRawSync(entry.data)
    const crc = crc32(entry.data)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0, 6)
    localHeader.writeUInt16LE(8, 8) // DEFLATE
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(compressed.length, 18)
    localHeader.writeUInt32LE(entry.data.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)
    localParts.push(localHeader, nameBuf, compressed)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0, 8)
    centralHeader.writeUInt16LE(8, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(compressed.length, 20)
    centralHeader.writeUInt32LE(entry.data.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)
    centralParts.push(centralHeader, nameBuf)

    offset += localHeader.length + nameBuf.length + compressed.length
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, ...centralParts, eocd])
}

function buildWorksheetXml(rows: ReadonlyArray<ReadonlyArray<string | number>>): string {
  const colLetter = (idx: number): string => {
    let s = ''
    let n = idx + 1
    while (n > 0) {
      const rem = (n - 1) % 26
      s = String.fromCharCode(65 + rem) + s
      n = Math.floor((n - 1) / 26)
    }
    return s
  }

  const sheetRows = rows
    .map((row, rIdx) => {
      const cells = row
        .map((val, cIdx) => {
          const ref = `${colLetter(cIdx)}${rIdx + 1}`
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}"><v>${val}</v></c>`
          }
          return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(val)}</t></is></c>`
        })
        .join('')
      return `<row r="${rIdx + 1}">${cells}</row>`
    })
    .join('')

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`
}

function bugRowsForSheet(bugs: readonly BugRecord[]): Array<Array<string | number>> {
  return [
    ['Bug ID', 'Title', 'Classification', 'Severity', 'Priority', 'Feature', 'Screen', 'Occurrences', 'Actual Result', 'Recommendation'],
    ...bugs.map((b) => [
      b.bugId,
      b.title,
      b.issueClassification,
      b.severity,
      b.priority,
      b.featureName ?? '',
      b.screenName ?? '',
      b.occurrenceCount,
      b.actualResult,
      b.recommendedAction,
    ]),
  ]
}

export function exportReportXlsx(report: FinalQaReport): Buffer {
  const allAppBugs = [...report.confirmedBugs, ...report.suspectedIssues]
  const sheets: Array<{ name: string; rows: Array<Array<string | number>> }> = [
    {
      name: 'Summary',
      rows: [
        ['Field', 'Value'],
        ['Report ID', report.reportId],
        ['Run ID', report.runId],
        ['Application', `${report.executiveSummary.appName} (${report.executiveSummary.appVersion})`],
        ['Device', report.executiveSummary.deviceInfo],
        ['Verdict', report.executiveSummary.verdict],
        ['Completion Status', report.executiveSummary.completionStatus],
        ['Total Planned Tests', report.testExecutionSummary.totalPlanned],
        ['Total Executed Tests', report.testExecutionSummary.totalExecuted],
        ['Passed', report.testExecutionSummary.passed],
        ['Failed', report.testExecutionSummary.failed],
        ['Blocked', report.testExecutionSummary.blocked],
        ['Skipped', report.testExecutionSummary.skipped],
        ['Untested', report.testExecutionSummary.untested],
        ['Pass %', report.testExecutionSummary.passPercentage],
        ['Confirmed Bugs', report.bugSummary.totalUniqueConfirmedBugs],
        ['Suspected Issues', report.bugSummary.totalSuspectedIssues],
      ],
    },
    {
      name: 'Test Cases',
      rows: [
        ['Test Case ID', 'Name', 'Feature', 'Status', 'Duration (ms)', 'Error'],
        ...report.testCases.map((tc) => [tc.testCaseId, tc.name, tc.featureName ?? '', tc.status, tc.durationMs, tc.error ?? '']),
      ],
    },
    { name: 'All Bugs', rows: bugRowsForSheet(allAppBugs) },
    { name: 'Critical Bugs', rows: bugRowsForSheet(allAppBugs.filter((b) => b.severity === 'CRITICAL')) },
    { name: 'High Severity Bugs', rows: bugRowsForSheet(allAppBugs.filter((b) => b.severity === 'HIGH')) },
    { name: 'Medium Severity Bugs', rows: bugRowsForSheet(allAppBugs.filter((b) => b.severity === 'MEDIUM')) },
    { name: 'Low Severity Bugs', rows: bugRowsForSheet(allAppBugs.filter((b) => b.severity === 'LOW')) },
    {
      name: 'Coverage',
      rows: [
        ['Metric', 'Value'],
        ['Discovered Screens', report.coverageSummary.totalDiscoveredScreens],
        ['Tested Screens', report.coverageSummary.totalTestedScreens],
        ['Screen Coverage %', report.coverageSummary.screenCoveragePercent],
        ['Discovered Features', report.coverageSummary.totalDiscoveredFeatures],
        ['Tested Features', report.coverageSummary.totalTestedFeatures],
        ['Feature Coverage %', report.coverageSummary.featureCoveragePercent],
        ['Element Coverage %', report.coverageSummary.elementCoveragePercent],
        ['Requested Test Coverage %', report.coverageSummary.requestedTestCoveragePercent],
      ],
    },
    {
      name: 'Performance',
      rows: [
        ['Metric', 'Value'],
        ['Launch Time (ms)', report.performance?.launchTimeMs ?? 'N/A'],
        ['Screen Load Time (ms)', report.performance?.screenLoadTimeMs ?? 'N/A'],
        ['Action Response Time (ms)', report.performance?.actionResponseTimeMs ?? 'N/A'],
        ['CPU %', report.performance?.cpuPercent ?? 'N/A'],
        ['Memory (MB)', report.performance?.memoryMb ?? 'N/A'],
        ['Frame Jank %', report.performance?.frameJankPercent ?? 'N/A'],
        ['Crashes', report.performance?.crashCount ?? report.bugSummary.totalCrashes],
        ['ANRs', report.performance?.anrCount ?? report.bugSummary.totalAnrs],
      ],
    },
    {
      name: 'Untested Features',
      rows: [
        ['Feature / Area', 'Reason'],
        ...report.coverageSummary.remainingUntestedFeatures.map((u) => [u.feature, u.reason]),
      ],
    },
    {
      name: 'Automation and Environment',
      rows: bugRowsForSheet([...report.automationFailures, ...report.environmentIssues]),
    },
  ]

  const entries: Array<{ name: string; data: Buffer }> = [
    {
      name: '[Content_Types].xml',
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n  ')}
</Types>`,
        'utf8',
      ),
    },
    {
      name: '_rels/.rels',
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
        'utf8',
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets.map((s, i) => `<sheet name="${escapeXml(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n    ')}
  </sheets>
</workbook>`,
        'utf8',
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n  ')}
</Relationships>`,
        'utf8',
      ),
    },
    ...sheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: Buffer.from(buildWorksheetXml(s.rows), 'utf8'),
    })),
  ]

  return createZipBuffer(entries)
}

// ---- 4. Multi-Page PDF 1.4 Exporter ----------------------------------------
function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

export function exportReportPdf(report: FinalQaReport): Buffer {
  const lines: string[] = [
    `QA REPORT: ${report.executiveSummary.appName} (${report.executiveSummary.appVersion})`,
    `Run ID: ${report.runId} | Verdict: ${report.executiveSummary.verdict.toUpperCase()} | Status: ${report.executiveSummary.completionStatus}`,
    `Device: ${report.executiveSummary.deviceInfo} | Duration: ${report.executiveSummary.durationMs}ms`,
    `------------------------------------------------------------------------`,
    `TEST EXECUTION SUMMARY`,
    `Planned: ${report.testExecutionSummary.totalPlanned} | Executed: ${report.testExecutionSummary.totalExecuted} | Pass Rate: ${report.testExecutionSummary.passPercentage}%`,
    `Passed: ${report.testExecutionSummary.passed} | Failed: ${report.testExecutionSummary.failed} | Blocked: ${report.testExecutionSummary.blocked} | Skipped: ${report.testExecutionSummary.skipped} | Untested: ${report.testExecutionSummary.untested}`,
    `------------------------------------------------------------------------`,
    `BUG SUMMARY & SEVERITY DISTRIBUTION`,
    `Confirmed Bugs: ${report.bugSummary.totalUniqueConfirmedBugs} | Suspected: ${report.bugSummary.totalSuspectedIssues} | Occurrences: ${report.bugSummary.totalBugOccurrences}`,
    `CRITICAL: ${report.bugSummary.criticalBugs} | HIGH: ${report.bugSummary.highBugs} | MEDIUM: ${report.bugSummary.mediumBugs} | LOW: ${report.bugSummary.lowBugs}`,
    `Crashes: ${report.bugSummary.totalCrashes} | ANRs: ${report.bugSummary.totalAnrs} | Automation: ${report.bugSummary.automationFailures} | Env: ${report.bugSummary.environmentFailures}`,
    `------------------------------------------------------------------------`,
    `COVERAGE SUMMARY`,
    `Screens: ${report.coverageSummary.totalTestedScreens}/${report.coverageSummary.totalDiscoveredScreens} (${report.coverageSummary.screenCoveragePercent}%) | Features: ${report.coverageSummary.totalTestedFeatures}/${report.coverageSummary.totalDiscoveredFeatures} (${report.coverageSummary.featureCoveragePercent}%) | Elements: ${report.coverageSummary.elementCoveragePercent}%`,
    `------------------------------------------------------------------------`,
    `DETAILED BUG REPORTS`,
  ]

  const allBugs = [...report.confirmedBugs, ...report.suspectedIssues]
  if (allBugs.length === 0) {
    lines.push('No confirmed or suspected application bugs recorded.')
  } else {
    for (const b of allBugs) {
      lines.push(`[${b.severity}/${b.priority}] ${b.bugId}: ${b.title} (${b.occurrenceCount}x)`)
      lines.push(`  Feature: ${b.featureName ?? 'N/A'} | Screen: ${b.screenName ?? 'N/A'}`)
      lines.push(`  Actual: ${b.actualResult.slice(0, 110)}`)
      if (b.screenshotBefore || b.screenshotAfter) {
        lines.push(`  Screenshots: before=${b.screenshotBefore ?? 'none'} after=${b.screenshotAfter ?? 'none'}`)
      }
      lines.push(`  Action: ${b.recommendedAction.slice(0, 110)}`)
    }
  }

  lines.push('------------------------------------------------------------------------')
  lines.push('DEVELOPER RECOMMENDATIONS')
  for (const rec of report.developerRecommendations) {
    lines.push(`- ${rec.slice(0, 115)}`)
  }

  const linesPerPage = 42
  const pages: string[][] = []
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage))
  }
  if (pages.length === 0) pages.push(['Empty QA Report'])

  // Build PDF objects: 1=Catalog, 2=Pages, 3=Font, then 2 objects per page (Page + Content)
  const objects: string[] = []
  const pageObjIds: number[] = []
  let nextId = 4

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const pageId = nextId++
    const contentId = nextId++
    pageObjIds.push(pageId)

    const ops: string[] = ['BT', '/F1 10 Tf', '40 760 Td', '14 TL']
    for (const line of pages[pIdx]!) {
      ops.push(`(${escapePdfText(line)}) Tj T*`)
    }
    ops.push(`ET`)
    // Vector bar chart on page 1 for severity distribution
    if (pIdx === 0) {
      const maxVal = Math.max(1, report.bugSummary.criticalBugs, report.bugSummary.highBugs, report.bugSummary.mediumBugs, report.bugSummary.lowBugs)
      const bars = [
        report.bugSummary.criticalBugs,
        report.bugSummary.highBugs,
        report.bugSummary.mediumBugs,
        report.bugSummary.lowBugs,
      ]
      bars.forEach((val, idx) => {
        const w = Math.max(2, Math.round((val / maxVal) * 80))
        ops.push(`0.2 0.5 0.8 rg ${460} ${740 - idx * 14} ${w} 8 re f`)
      })
    }
    // Page number footer
    ops.push(`BT /F1 9 Tf 270 28 Td (Page ${pIdx + 1} of ${pages.length}) Tj ET`)
    const stream = ops.join('\n')

    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    )
    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    )
  }

  const headerObjs = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`,
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
  ]
  const allObjs = [...headerObjs, ...objects]

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = [0]
  for (const obj of allObjs) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'))
    pdf += obj
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8')
  pdf += `xref\n0 ${allObjs.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]!).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${allObjs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf, 'utf8')
}

export function exportReportToFormat(
  report: FinalQaReport,
  format: ReportExportFormat,
): { contentType: string; extension: string; data: Buffer } {
  switch (format) {
    case 'json':
      return { contentType: 'application/json; charset=utf-8', extension: 'json', data: exportReportJson(report) }
    case 'html':
      return { contentType: 'text/html; charset=utf-8', extension: 'html', data: exportReportHtml(report) }
    case 'xlsx':
      return {
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        extension: 'xlsx',
        data: exportReportXlsx(report),
      }
    case 'pdf':
      return { contentType: 'application/pdf', extension: 'pdf', data: exportReportPdf(report) }
  }
}
