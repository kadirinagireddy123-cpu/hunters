import { autoMatchColumns, parseCsv } from './csvParser.ts';
import { runDeterministicAudit } from './chartAudit.ts';
import type { ExtractedChart } from './types.ts';

export interface SelfTestCaseResult {
  name: string;
  passed: boolean;
  detail: string;
}

function makeBaseChart(overrides: Partial<ExtractedChart>): ExtractedChart {
  return {
    readable: true,
    unreadableReason: '',
    chartType: 'bar',
    title: 'Test Chart',
    xLabels: ['A', 'B'],
    xIsDateOrTime: false,
    xDateStart: null,
    xDateEnd: null,
    xOrderInverted: false,
    xGapType: 'uniform',
    yAxis: {
      readable: true,
      min: 0,
      max: 120,
      ticks: [0, 30, 60, 90, 120],
      unit: '',
      isInverted: false,
      tickGapType: 'uniform',
    },
    secondaryYAxis: {
      present: false,
      readable: false,
      min: null,
      max: null,
      ticks: [],
      unit: '',
      isInverted: false,
      tickGapType: 'uniform',
    },
    series: [
      {
        name: 'Value',
        values: [100, 108],
        displayedLabels: [],
        axisAssignment: 'primary',
      },
    ],
    has3DEffect: false,
    usesScaledIcons: false,
    pieSumClaimed: null,
    extractedClaimInImage: '',
    sampleSizeMentioned: null,
    ...overrides,
  };
}

export function runAllDeterministicTests(): SelfTestCaseResult[] {
  const results: SelfTestCaseResult[] = [];

  // 1. Truncated bar chart (100 vs 108 starting at 96 -> 3.0x visual vs 8.0% real)
  {
    const chart = makeBaseChart({
      chartType: 'bar',
      xLabels: ['Q1', 'Q2'],
      yAxis: {
        readable: true,
        min: 96,
        max: 110,
        ticks: [96, 98, 100, 102, 104, 106, 108, 110],
        unit: '$',
        isInverted: false,
        tickGapType: 'uniform',
      },
      series: [{ name: 'Revenue', values: [100, 108], displayedLabels: [], axisAssignment: 'primary' }],
    });
    const csv = parseCsv('Quarter,Revenue\nQ1,100\nQ2,108');
    const mapping = autoMatchColumns(csv, chart);
    const audit = runDeterministicAudit(chart, csv, mapping, 'Revenue tripled in Q2');
    const f = audit.findings.find((x) => x.id === 'bar-zero-truncated');
    const passed =
      audit.overallVerdict === 'misleading' &&
      f !== undefined &&
      f.metrics?.visualRatio === 3 &&
      f.metrics?.actualPctDiff === 8 &&
      audit.honestChart.yMin === 0;
    results.push({
      name: '1. Truncated bar Y-axis math (3.0x visual vs 8.0% real)',
      passed,
      detail: f ? f.gapSummary : 'Missing bar-zero-truncated finding',
    });
  }

  // 2. Honest non-zero line chart (must NOT cry wolf)
  {
    const chart = makeBaseChart({
      chartType: 'line',
      xLabels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      yAxis: {
        readable: true,
        min: 70,
        max: 75,
        ticks: [70, 71, 72, 73, 74, 75],
        unit: '',
        isInverted: false,
        tickGapType: 'uniform',
      },
      series: [
        { name: 'Temp', values: [71.2, 72.4, 71.8, 73.1, 72.6], displayedLabels: [], axisAssignment: 'primary' },
      ],
    });
    const csv = parseCsv('Day,Temp\nMon,71.2\nTue,72.4\nWed,71.8\nThu,73.1\nFri,72.6');
    const mapping = autoMatchColumns(csv, chart);
    const audit = runDeterministicAudit(chart, csv, mapping, 'Temperature stayed steady around 72');
    const passed =
      audit.overallVerdict === 'honest' &&
      audit.findings.some((x) => x.id === 'line-nonzero-ok') &&
      !audit.findings.some((x) => x.status === 'misleading');
    results.push({
      name: '2. Honest non-zero line chart allowed without false alarm',
      passed,
      detail: `Verdict: ${audit.overallVerdict} (${audit.headlineSummary})`,
    });
  }

  // 3. Uneven Y-axis ticks & inverted Y-axis
  {
    const chart = makeBaseChart({
      chartType: 'line',
      xLabels: ['2021', '2022', '2023', '2024'],
      yAxis: {
        readable: true,
        min: 0,
        max: 100,
        ticks: [0, 10, 20, 100],
        unit: '',
        isInverted: true,
        tickGapType: 'uneven',
      },
      series: [{ name: 'Metric', values: [10, 18, 25, 85], displayedLabels: [], axisAssignment: 'primary' }],
    });
    const audit = runDeterministicAudit(chart, null, autoMatchColumns(parseCsv(''), chart), '');
    const hasUneven = audit.findings.some((x) => x.id === 'y-axis-uneven');
    const hasInv = audit.findings.some((x) => x.id === 'y-axis-inverted');
    results.push({
      name: '3. Uneven Y-axis gaps and flipped Y-axis detection',
      passed: hasUneven && hasInv && audit.overallVerdict === 'misleading',
      detail: `uneven=${hasUneven}, inverted=${hasInv}`,
    });
  }

  // 4. Dual Y-axis correlation check
  {
    const chart = makeBaseChart({
      chartType: 'line',
      xLabels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
      yAxis: { readable: true, min: 0, max: 100, ticks: [0, 50, 100], unit: '', isInverted: false, tickGapType: 'uniform' },
      secondaryYAxis: {
        present: true,
        readable: true,
        min: 50,
        max: 65,
        ticks: [50, 55, 60, 65],
        unit: '',
        isInverted: false,
        tickGapType: 'uniform',
      },
      series: [
        { name: 'IceCream', values: [20, 35, 50, 45, 70, 90], displayedLabels: [], axisAssignment: 'primary' },
        { name: 'Sunglasses', values: [62, 54, 60, 51, 58, 53], displayedLabels: [], axisAssignment: 'secondary' },
      ],
    });
    const csv = parseCsv('Month,IceCream,Sunglasses\nJan,20,62\nFeb,35,54\nMar,50,60\nApr,45,51\nMay,70,58\nJun,90,53');
    const mapping = autoMatchColumns(csv, chart);
    const audit = runDeterministicAudit(chart, csv, mapping, 'Ice cream sales caused sunglasses sales to move');
    const dual = audit.findings.find((x) => x.id === 'dual-y-axis');
    const causal = audit.findings.find((x) => x.id === 'causal-claim');
    results.push({
      name: '4. Dual Y-axis weak correlation & causal claim check',
      passed: Boolean(dual && causal && typeof dual.metrics?.pearsonR === 'number' && Math.abs(dual.metrics.pearsonR) < 0.65),
      detail: dual ? dual.gapSummary : 'Missing dual-axis finding',
    });
  }

  // 5. Cherry-picked date range (only when CSV has wider span)
  {
    const chart = makeBaseChart({
      chartType: 'line',
      xIsDateOrTime: true,
      xLabels: ['2024-03', '2024-04', '2024-05', '2024-06', '2024-07', '2024-08'],
      xDateStart: '2024-03',
      xDateEnd: '2024-08',
      series: [{ name: 'Signups', values: [100, 108, 116, 125, 136, 145], displayedLabels: [], axisAssignment: 'primary' }],
    });
    const csv = parseCsv(
      'Month,Signups\n2023-09,180\n2023-10,172\n2023-11,158\n2023-12,140\n2024-01,122\n2024-02,110\n2024-03,100\n2024-04,108\n2024-05,116\n2024-06,125\n2024-07,136\n2024-08,145\n2024-09,138\n2024-10,130'
    );
    const mapping = autoMatchColumns(csv, chart);
    const auditWithoutCsv = runDeterministicAudit(chart, null, { xColumn: null, yColumn: null, secondaryYColumn: null, dateColumn: null, percentageColumn: null }, 'Signups grew 45%');
    const auditWithCsv = runDeterministicAudit(chart, csv, mapping, 'Signups grew 45%');
    const dateFinding = auditWithCsv.findings.find((x) => x.id === 'date-cherry-pick');
    const noFalseAlarmWithoutCsv = !auditWithoutCsv.findings.some((x) => x.id === 'date-cherry-pick');
    results.push({
      name: '5. Cherry-picked date range checked only when CSV is wider',
      passed: Boolean(dateFinding && noFalseAlarmWithoutCsv && dateFinding.metrics?.hiddenRows === 8),
      detail: dateFinding ? dateFinding.gapSummary : 'Missing cherry-pick finding',
    });
  }

  // 6. Pie chart sum != 100% + CSV raw mismatch
  {
    const chart = makeBaseChart({
      chartType: 'pie',
      xLabels: ['Cloud', 'On-Prem', 'Hybrid'],
      yAxis: { readable: true, min: 0, max: 100, ticks: [], unit: '%', isInverted: false, tickGapType: 'uniform' },
      series: [
        {
          name: 'Share',
          values: [48, 42, 28],
          displayedLabels: ['48%', '42%', '28%'],
          axisAssignment: 'primary',
        },
      ],
      has3DEffect: true,
    });
    const csv = parseCsv('Platform,Customers\nCloud,320\nOn-Prem,340\nHybrid,340');
    const mapping = autoMatchColumns(csv, chart);
    const audit = runDeterministicAudit(chart, csv, mapping, '');
    const pieSum = audit.findings.find((x) => x.id === 'pie-sum-mismatch');
    const csvMismatch = audit.findings.find((x) => x.id === 'csv-percent-mismatch');
    const has3d = audit.findings.find((x) => x.id === '3d-distortion');
    results.push({
      name: '6. Pie sum != 100%, raw CSV share mismatch, and 3D tilt',
      passed: Boolean(pieSum && csvMismatch && has3d),
      detail: `pieSum=${pieSum?.metrics?.pieSum}, csvMismatch=${Boolean(csvMismatch)}, 3D=${Boolean(has3d)}`,
    });
  }

  // 7. Percent vs Percentage Points & Small-n trend
  {
    const chart = makeBaseChart({
      chartType: 'line',
      xLabels: ['2022', '2023', '2024'],
      yAxis: { readable: true, min: 0, max: 10, ticks: [0, 2, 4, 6, 8, 10], unit: '%', isInverted: false, tickGapType: 'uniform' },
      series: [{ name: 'Rate', values: [4, 5, 6], displayedLabels: ['4%', '5%', '6%'], axisAssignment: 'primary' }],
    });
    const audit = runDeterministicAudit(
      chart,
      null,
      { xColumn: null, yColumn: null, secondaryYColumn: null, dateColumn: null, percentageColumn: null },
      'This surging trend rose 2% over three years'
    );
    const pp = audit.findings.find((x) => x.id === 'percent-vs-pp');
    const smallN = audit.findings.find((x) => x.id === 'small-sample-trend');
    results.push({
      name: '7. "Percent" vs "percentage points" & small-n trend',
      passed: Boolean(pp && smallN),
      detail: pp ? pp.gapSummary : 'Missing percent-vs-pp finding',
    });
  }

  // 8. Unreadable chart returns "I can't verify this" without guessing
  {
    const blurry = makeBaseChart({
      readable: false,
      unreadableReason: 'Y-axis numbers are blurry and cropped.',
      xLabels: [],
      series: [],
    });
    const audit = runDeterministicAudit(
      blurry,
      null,
      { xColumn: null, yColumn: null, secondaryYColumn: null, dateColumn: null, percentageColumn: null },
      'Sales doubled'
    );
    const passed =
      audit.overallVerdict === 'unverifiable' &&
      audit.findings.some((f) => f.friendExplanation.toLowerCase().includes("can't verify")) &&
      !audit.honestChart.canRedraw;
    results.push({
      name: '8. Unreadable image outputs "I can\'t verify this"',
      passed,
      detail: audit.headlineSummary,
    });
  }

  // 9. Honest zero-based bar chart matches CSV
  {
    const chart = makeBaseChart({
      chartType: 'bar',
      xLabels: ['Q1', 'Q2', 'Q3', 'Q4'],
      yAxis: { readable: true, min: 0, max: 450, ticks: [0, 100, 200, 300, 400], unit: '', isInverted: false, tickGapType: 'uniform' },
      series: [{ name: 'Tickets', values: [400, 360, 330, 300], displayedLabels: [], axisAssignment: 'primary' }],
    });
    const csv = parseCsv('Quarter,Tickets\nQ1,400\nQ2,360\nQ3,330\nQ4,300');
    const audit = runDeterministicAudit(chart, csv, autoMatchColumns(csv, chart), 'Tickets dropped 25%');
    results.push({
      name: '9. Honest zero-based bar chart passes cleanly',
      passed: audit.overallVerdict === 'honest',
      detail: audit.headlineSummary,
    });
  }

  // 10. Semicolon-delimited + BOM CSV + CSV-only audit
  {
    const rawCsv = '\uFEFFMonth;Revenue\nJan;$10k\nFeb;$12k\nMar;$15k';
    const csv = parseCsv(rawCsv);
    const noImg = makeBaseChart({
      readable: false,
      unreadableReason: 'No chart image uploaded.',
      xLabels: [],
      series: [],
    });
    const mapping = autoMatchColumns(csv, noImg);
    const audit = runDeterministicAudit(noImg, csv, mapping, 'Revenue doubled!');
    const hasSummary = audit.findings.some((f) => f.id === 'csv-summary');
    const hasClaimMismatch = audit.findings.some((f) => f.id === 'claim-math-mismatch');
    const passed =
      csv.rowCount === 3 &&
      mapping.xColumn === 'Month' &&
      mapping.yColumn === 'Revenue' &&
      hasSummary &&
      hasClaimMismatch &&
      audit.honestChart.canRedraw;
    results.push({
      name: '10. Semicolon/BOM CSV & CSV-only audit with honest chart',
      passed,
      detail: `rows=${csv.rowCount}, x=${mapping.xColumn}, y=${mapping.yColumn}, redraw=${audit.honestChart.canRedraw}`,
    });
  }

  // 11. Mismatched CSV uploaded alongside an existing chart
  {
    const chart = makeBaseChart({
      chartType: 'bar',
      xLabels: ['Q1', 'Q2'],
      yAxis: { readable: true, min: 0, max: 120, ticks: [0, 60, 120], unit: '', isInverted: false, tickGapType: 'uniform' },
      series: [{ name: 'Sales', values: [50, 100], displayedLabels: [], axisAssignment: 'primary' }],
    });
    const otherCsv = parseCsv('Region,Headcount\nNorth,42\nSouth,58\nWest,71');
    const mapping = autoMatchColumns(otherCsv, chart);
    const audit = runDeterministicAudit(chart, otherCsv, mapping, '');
    const mismatch = audit.findings.find((f) => f.id === 'csv-label-mismatch');
    results.push({
      name: '11. Unmatched CSV labels trigger clear diagnostic instead of silence',
      passed: Boolean(mismatch && audit.honestChart.canRedraw),
      detail: mismatch ? mismatch.gapSummary : 'Missing csv-label-mismatch finding',
    });
  }

  return results;
}
