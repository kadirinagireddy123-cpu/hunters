import { parseDateTimestamp, parseNumericCell } from './csvParser.ts';
import type {
  AuditResult,
  CheckFinding,
  ColumnMapping,
  ExtractedChart,
  HonestChartSpec,
  ParsedCsv,
} from './types.ts';

function fmt(n: number, decimals = 1): string {
  if (!Number.isFinite(n)) return '∞';
  const rounded = Math.abs(n - Math.round(n)) < 0.05 ? Math.round(n) : Number(n.toFixed(decimals));
  return rounded.toLocaleString('en-US', {
    maximumFractionDigits: decimals,
  });
}

function normalizeToken(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function pearsonCorrelation(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  if (den === 0) return null;
  return num / den;
}

interface MatchedPoint {
  label: string;
  csvVal: number | null;
  chartVal: number | null;
  dateMs: number | null;
}

function alignChartWithCsv(
  extracted: ExtractedChart,
  csv: ParsedCsv | null,
  mapping: ColumnMapping
): {
  points: MatchedPoint[];
  fullCsvSeries: Array<{ label: string; value: number; secondaryValue: number | null; dateMs: number | null }>;
} {
  if (!csv || csv.rowCount === 0 || !mapping.yColumn) {
    return { points: [], fullCsvSeries: [] };
  }

  const fullCsvSeries: Array<{
    label: string;
    value: number;
    secondaryValue: number | null;
    dateMs: number | null;
  }> = [];

  for (let i = 0; i < csv.rows.length; i++) {
    const row = csv.rows[i];
    const val = parseNumericCell(row[mapping.yColumn]);
    if (val === null) continue;
    const label =
      (mapping.xColumn ? row[mapping.xColumn] : undefined) ||
      (mapping.dateColumn ? row[mapping.dateColumn] : undefined) ||
      `Row ${i + 1}`;
    const secVal = mapping.secondaryYColumn ? parseNumericCell(row[mapping.secondaryYColumn]) : null;
    const dateMs = mapping.dateColumn
      ? parseDateTimestamp(row[mapping.dateColumn])
      : parseDateTimestamp(label);
    fullCsvSeries.push({ label, value: val, secondaryValue: secVal, dateMs });
  }

  // Sort chronologically if all rows have valid dates
  if (fullCsvSeries.length > 1 && fullCsvSeries.every((r) => r.dateMs !== null)) {
    fullCsvSeries.sort((a, b) => (a.dateMs ?? 0) - (b.dateMs ?? 0));
  }

  const primarySeries = extracted.series[0]?.values ?? [];
  const points: MatchedPoint[] = [];

  for (let i = 0; i < extracted.xLabels.length; i++) {
    const lbl = extracted.xLabels[i];
    const lblNorm = normalizeToken(lbl);
    const lblDate = parseDateTimestamp(lbl);
    const matchedRow = fullCsvSeries.find((r) => {
      if (lblDate !== null && r.dateMs !== null && r.dateMs === lblDate) return true;
      return normalizeToken(r.label) === lblNorm;
    });
    points.push({
      label: lbl,
      csvVal: matchedRow ? matchedRow.value : null,
      chartVal: primarySeries[i] ?? null,
      dateMs: matchedRow ? matchedRow.dateMs : lblDate,
    });
  }

  return { points, fullCsvSeries };
}

function parseClaimIntent(claimText: string): {
  claimedMultiplier: number | null;
  claimedPctChange: number | null;
  usesPercentWord: boolean;
  usesPercentagePointsPhrase: boolean;
  hasCausalClaim: boolean;
  causalPhrase: string | null;
  hasBroadTrendClaim: boolean;
} {
  const lower = claimText.toLowerCase();

  let claimedMultiplier: number | null = null;
  let claimedPctChange: number | null = null;

  if (/\bdoubled\b|\b2x\b|\btwo times\b|\btwice as\b/.test(lower)) {
    claimedMultiplier = 2;
    claimedPctChange = 100;
  } else if (/\btripled\b|\b3x\b|\bthree times\b/.test(lower)) {
    claimedMultiplier = 3;
    claimedPctChange = 200;
  } else if (/\bquadrupled\b|\b4x\b|\bfour times\b/.test(lower)) {
    claimedMultiplier = 4;
    claimedPctChange = 300;
  } else if (/\bhalved\b|\bcut in half\b/.test(lower)) {
    claimedMultiplier = 0.5;
    claimedPctChange = -50;
  } else {
    const multMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:x|times)\s*(?:higher|bigger|taller|larger|more|as\s+\w+)/);
    if (multMatch) {
      const m = Number(multMatch[1]);
      if (Number.isFinite(m) && m > 0) {
        claimedMultiplier = m;
        claimedPctChange = (m - 1) * 100;
      }
    }
  }

  const pctMatch = lower.match(/(?:up|grew|rose|increased|jumped|higher|drop(?:ped)?|fell|down|by)\s+(\d+(?:\.\d+)?)\s*(%|percent\b|percentage points?\b)/);
  const usesPercentagePointsPhrase = /\bpercentage points?\b|\bppts?\b/.test(lower);
  const usesPercentWord = !usesPercentagePointsPhrase && /%|\bpercent\b/.test(lower);

  if (pctMatch && claimedPctChange === null) {
    const rawNum = Number(pctMatch[1]);
    if (Number.isFinite(rawNum)) {
      const isDrop = /\b(drop(?:ped)?|fell|down|decrease(?:d)?|lower)\b/.test(pctMatch[0]);
      claimedPctChange = isDrop ? -rawNum : rawNum;
    }
  }

  const causalPatterns = [
    'caused by',
    'causes',
    'caused',
    'because of',
    'due to',
    'leads to',
    'led to',
    'drives',
    'drove',
    'results in',
    'resulted in',
    'proves that',
    'makes ',
  ];
  const causalHit = causalPatterns.find((p) => lower.includes(p)) ?? null;

  const hasBroadTrendClaim = /\b(trend|surging|skyrocketing|plummeting|collapse|consistent|long-term|long term|steady growth|always|every year|proves)\b/.test(
    lower
  );

  return {
    claimedMultiplier,
    claimedPctChange,
    usesPercentWord,
    usesPercentagePointsPhrase,
    hasCausalClaim: causalHit !== null,
    causalPhrase: causalHit,
    hasBroadTrendClaim,
  };
}

function buildHonestChart(
  extracted: ExtractedChart,
  csv: ParsedCsv | null,
  mapping: ColumnMapping,
  fullCsvSeries: Array<{ label: string; value: number; secondaryValue: number | null; dateMs: number | null }>
): HonestChartSpec {
  const canUseCsv = fullCsvSeries.length >= 2 && mapping.yColumn !== null;

  if (!extracted.readable && !canUseCsv) {
    return {
      canRedraw: false,
      reasonIfUnavailable:
        "I can't redraw this chart honestly because the image values aren't clear enough to read and no source CSV was uploaded.",
      chartType: 'bar',
      title: 'Unavailable',
      xLabel: '',
      yLabel: '',
      unit: '',
      labels: [],
      series: [],
      yMin: 0,
      yMax: 100,
      sourceNote: '',
    };
  }

  const unit = extracted.yAxis.unit || '';

  if (canUseCsv) {
    const labels = fullCsvSeries.map((r) => r.label);
    const primaryValues = fullCsvSeries.map((r) => r.value);
    const hasSecondary =
      mapping.secondaryYColumn !== null &&
      fullCsvSeries.every((r) => r.secondaryValue !== null && r.secondaryValue !== 0);

    // If dual-axis comparison, normalize both series to Base = 100 so scales aren't rigged
    if (extracted.secondaryYAxis.present && hasSecondary) {
      const baseA = primaryValues[0] || 1;
      const secRaw = fullCsvSeries.map((r) => r.secondaryValue as number);
      const baseB = secRaw[0] || 1;
      const normA = primaryValues.map((v) => Number(((v / baseA) * 100).toFixed(2)));
      const normB = secRaw.map((v) => Number(((v / baseB) * 100).toFixed(2)));
      const all = [...normA, ...normB];
      const minV = Math.min(...all);
      const maxV = Math.max(...all);
      const pad = Math.max(5, (maxV - minV) * 0.15);

      return {
        canRedraw: true,
        chartType: 'line',
        title: `${extracted.title || 'Honest Comparison'} (Indexed to 100 at Start)`,
        xLabel: mapping.xColumn || 'Category',
        yLabel: 'Index (Start = 100)',
        unit: '',
        labels,
        series: [
          { name: mapping.yColumn || 'Series A', values: normA, color: '#1D4ED8' },
          { name: mapping.secondaryYColumn || 'Series B', values: normB, color: '#0F766E' },
        ],
        yMin: Math.floor(Math.max(0, minV - pad)),
        yMax: Math.ceil(maxV + pad),
        sourceNote: 'Redrawn from full CSV with both series indexed to 100 so dual axes cannot manufacture visual overlap.',
      };
    }

    const chartType: 'bar' | 'line' | 'pie' =
      extracted.chartType === 'line' || extracted.chartType === 'area'
        ? 'line'
        : extracted.chartType === 'pie'
          ? 'bar'
          : 'bar';

    const minV = Math.min(...primaryValues);
    const maxV = Math.max(...primaryValues);

    let yMin = 0;
    let yMax = maxV > 0 ? maxV * 1.15 : 10;
    if (chartType === 'line') {
      const span = Math.max(1, maxV - minV);
      yMin = minV >= 0 && minV < maxV * 0.25 ? 0 : Math.floor(minV - span * 0.15);
      yMax = Math.ceil(maxV + span * 0.15);
    } else {
      yMin = Math.min(0, minV);
    }

    return {
      canRedraw: true,
      chartType,
      title: `${extracted.title || mapping.yColumn || 'Honest View'} (From Source CSV)`,
      xLabel: mapping.xColumn || 'Category',
      yLabel: mapping.yColumn || 'Value',
      unit,
      labels,
      series: [{ name: mapping.yColumn || 'Value', values: primaryValues, color: '#1D4ED8' }],
      yMin,
      yMax,
      sourceNote:
        extracted.chartType === 'pie'
          ? 'Redrawn from source CSV as a zero-based bar chart so differences are proportional.'
          : chartType === 'bar'
            ? 'Redrawn from full CSV on a zero baseline with uniform axis spacing.'
            : 'Redrawn from full CSV with uniform chronological spacing.',
    };
  }

  // Redraw from extracted chart values
  const primary = extracted.series[0];
  const validPairs: Array<{ label: string; value: number }> = [];
  for (let i = 0; i < extracted.xLabels.length; i++) {
    const val = primary?.values?.[i];
    if (typeof val === 'number' && Number.isFinite(val)) {
      validPairs.push({ label: extracted.xLabels[i], value: val });
    }
  }

  if (validPairs.length < 2) {
    return {
      canRedraw: false,
      reasonIfUnavailable:
        "I can't redraw this chart reliably because not enough numeric values could be read from the image.",
      chartType: 'bar',
      title: 'Unavailable',
      xLabel: '',
      yLabel: '',
      unit: '',
      labels: [],
      series: [],
      yMin: 0,
      yMax: 100,
      sourceNote: '',
    };
  }

  const values = validPairs.map((p) => p.value);
  const labels = validPairs.map((p) => p.label);
  const minV = Math.min(...values);
  const maxV = Math.max(...values);

  if (extracted.chartType === 'pie') {
    const sum = values.reduce((a, b) => a + b, 0);
    // If slices don't add to 100, normalize or render as clear bar chart
    if (Math.abs(sum - 100) > 1.5) {
      return {
        canRedraw: true,
        chartType: 'bar',
        title: `${extracted.title || 'Reported Figures'} (Shown as Bars Instead of Pie)`,
        xLabel: 'Category',
        yLabel: unit || 'Reported Value',
        unit,
        labels,
        series: [{ name: primary?.name || 'Reported', values, color: '#1D4ED8' }],
        yMin: 0,
        yMax: Math.ceil(maxV * 1.15),
        sourceNote: `Original pie slices summed to ${fmt(sum)}%, not 100%. Shown as a zero-based bar chart so values aren't forced into a fake whole.`,
      };
    }
    return {
      canRedraw: true,
      chartType: 'pie',
      title: `${extracted.title || 'Shares'} (Flat 2D Proportions)`,
      xLabel: 'Category',
      yLabel: 'Share (%)',
      unit: '%',
      labels,
      series: [{ name: primary?.name || 'Share', values, color: '#1D4ED8' }],
      yMin: 0,
      yMax: 100,
      sourceNote: 'Redrawn flat in 2D without perspective tilt.',
    };
  }

  const isLine = extracted.chartType === 'line' || extracted.chartType === 'area';
  const span = Math.max(1, maxV - minV);
  const yMin = isLine
    ? minV >= 0 && minV < maxV * 0.25
      ? 0
      : Math.floor(minV - span * 0.15)
    : Math.min(0, minV);
  const yMax = isLine ? Math.ceil(maxV + span * 0.15) : Math.ceil(maxV * 1.15);

  return {
    canRedraw: true,
    chartType: isLine ? 'line' : 'bar',
    title: `${extracted.title || 'Honest Scale'} (Corrected)`,
    xLabel: 'Category',
    yLabel: primary?.name || 'Value',
    unit,
    labels,
    series: [{ name: primary?.name || 'Value', values, color: '#1D4ED8' }],
    yMin,
    yMax,
    sourceNote: isLine
      ? 'Redrawn with uniform axis intervals and upright orientation.'
      : 'Redrawn in flat 2D starting at zero with uniform intervals.',
  };
}

/**
 * Runs all deterministic audit checks on extracted chart metadata, optional CSV, and user claim.
 */
export function runDeterministicAudit(
  extracted: ExtractedChart,
  csv: ParsedCsv | null,
  mapping: ColumnMapping,
  userClaim: string
): AuditResult {
  const findings: CheckFinding[] = [];
  const combinedClaim = [userClaim.trim(), extracted.extractedClaimInImage?.trim()]
    .filter(Boolean)
    .join(' ');
  const claimIntent = parseClaimIntent(combinedClaim);
  const { points, fullCsvSeries } = alignChartWithCsv(extracted, csv, mapping);
  const usedCsv = csv !== null && csv.rowCount > 0 && mapping.yColumn !== null;

  // 0. Unreadable / missing image guard
  if (!extracted.readable) {
    const noImage = extracted.unreadableReason === 'No chart image uploaded.';
    findings.push({
      id: 'unreadable-image',
      category: 'verification_limit',
      status: 'unverifiable',
      title: noImage ? "I can't verify the visual chart without an image" : "I can't verify the visual chart scale",
      chartSuggests: noImage
        ? 'No chart image was provided to check bar heights, axis ticks, or 3D/icon distortion.'
        : 'The chart image could not be read clearly enough to extract reliable axis ticks or values.',
      dataSays: noImage
        ? usedCsv
          ? `Running data checks directly on your CSV (${fullCsvSeries.length} numeric rows in "${mapping.yColumn}").`
          : 'Upload a chart image or a CSV with numeric rows to begin.'
        : extracted.unreadableReason || 'Axis numbers, labels, or bar heights are missing or too blurry.',
      gapSummary: "I can't verify visual scaling without a readable chart image.",
      friendExplanation: noImage
        ? usedCsv
          ? `There's no chart image here, so I can't check axis tricks—but I checked the numbers in your CSV (${fullCsvSeries.length} rows) and plotted them cleanly below.`
          : "I can't verify anything yet because no readable chart image or CSV data was found."
        : "I can't verify this chart from the image because the axis numbers or data values aren't clear enough to read without guessing.",
    });
  }

  // Choose primary values (prefer aligned CSV values when available & aligned, else extracted, else full CSV)
  const matchedCsvValues = points
    .map((p) => p.csvVal)
    .filter((v): v is number => v !== null);
  const extractedValues = (extracted.series[0]?.values ?? []).filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );
  const activeValues =
    matchedCsvValues.length >= 2 && matchedCsvValues.length === extracted.xLabels.length
      ? matchedCsvValues
      : extractedValues.length >= 2
        ? extractedValues
        : fullCsvSeries.map((r) => r.value);

  // If both a readable chart AND a CSV are present, warn clearly if 0 labels matched
  if (usedCsv && extracted.readable && extracted.xLabels.length >= 2 && matchedCsvValues.length === 0) {
    const csvSampleLabels = fullCsvSeries.slice(0, 4).map((r) => r.label).join(', ');
    findings.push({
      id: 'csv-label-mismatch',
      category: 'verification_limit',
      status: 'unverifiable',
      title: "I can't match this CSV to the chart labels",
      chartSuggests: `The chart uses labels like ${extracted.xLabels.slice(0, 4).join(', ')}.`,
      dataSays: `The selected CSV column "${mapping.xColumn}" has values like ${csvSampleLabels || '(none)'}.`,
      gapSummary: `0 of ${extracted.xLabels.length} chart labels matched the CSV—check the column dropdowns above.`,
      friendExplanation: `I couldn't line up the rows in this CSV with the labels in the chart image. If this CSV goes with the chart, try picking a different X or Y column above; otherwise the Honest Chart panel on the right shows what's in your CSV.`,
    });
  }

  // When running on CSV without an image (or when CSV has valid series), summarize CSV stats clearly
  if (usedCsv && !extracted.readable && fullCsvSeries.length >= 2) {
    const first = fullCsvSeries[0];
    const last = fullCsvSeries[fullCsvSeries.length - 1];
    const vals = fullCsvSeries.map((r) => r.value);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const pct = first.value !== 0 ? ((last.value - first.value) / Math.abs(first.value)) * 100 : null;
    findings.push({
      id: 'csv-summary',
      category: 'percentage_math',
      status: 'ok',
      title: `CSV summary for "${mapping.yColumn}"`,
      chartSuggests: `${fullCsvSeries.length} rows from "${first.label}" to "${last.label}".`,
      dataSays: `Starts at ${fmt(first.value)}, ends at ${fmt(last.value)} (range ${fmt(minV)} to ${fmt(maxV)}).`,
      gapSummary: pct !== null ? `Overall change: ${pct >= 0 ? '+' : ''}${fmt(pct)}%.` : 'Computed from CSV rows.',
      friendExplanation: `Looking strictly at "${mapping.yColumn}" in your CSV, the numbers run from ${fmt(first.value)} (${first.label}) to ${fmt(last.value)} (${last.label})${pct !== null ? `, an overall change of ${pct >= 0 ? '+' : ''}${fmt(pct)}%` : ''}.`,
    });
  }

  // 1. Bar chart Y-axis baseline check (and honest tolerance for line charts)
  if (extracted.readable) {
    if (extracted.chartType === 'bar' || extracted.chartType === 'grouped_bar') {
      if (!extracted.yAxis.readable || extracted.yAxis.min === null || activeValues.length < 2) {
        findings.push({
          id: 'bar-zero-unverifiable',
          category: 'axis_zero',
          status: 'unverifiable',
          title: "I can't verify the bar chart's baseline",
          chartSuggests: 'Bars appear to compare magnitudes visually.',
          dataSays: 'The Y-axis minimum or bar values could not be read reliably.',
          gapSummary: "I can't verify whether the Y-axis starts at zero.",
          friendExplanation:
            "I can't verify if these bars are drawn to scale because the bottom number on the Y-axis isn't readable.",
        });
      } else {
        const yMin = extracted.yAxis.min;
        const positiveVals = activeValues.filter((v) => v > 0);
        if (positiveVals.length >= 2) {
          const vLow = Math.min(...positiveVals);
          const vHigh = Math.max(...positiveVals);

          if (yMin > 0 && yMin / vHigh > 0.02) {
            const hLow = vLow - yMin;
            const hHigh = vHigh - yMin;
            const actualPctDiff = ((vHigh - vLow) / vLow) * 100;
            const actualRatio = vHigh / vLow;

            if (hLow <= 0) {
              findings.push({
                id: 'bar-zero-truncated',
                category: 'axis_zero',
                status: 'misleading',
                title: 'Bar chart Y-axis does not start at zero',
                chartSuggests: `The shorter bar (${fmt(vLow)}) disappears or sits below the ${fmt(yMin)} floor while the taller bar (${fmt(vHigh)}) fills the chart.`,
                dataSays: `The actual numbers go from ${fmt(vLow)} to ${fmt(vHigh)}, which is a ${fmt(actualPctDiff)}% difference (${fmt(actualRatio, 2)}x).`,
                gapSummary: `Chopping off the bottom ${fmt(yMin)} hides the base and exaggerates a ${fmt(actualPctDiff)}% difference.`,
                friendExplanation: `Because bar charts represent totals with height, cutting the Y-axis at ${fmt(yMin)} instead of 0 shrinks the smaller bar away. In reality, ${fmt(vHigh)} is only ${fmt(actualPctDiff)}% higher than ${fmt(vLow)}.`,
                metrics: { yMin, vLow, vHigh, actualPctDiff: Number(actualPctDiff.toFixed(1)) },
              });
            } else {
              const visualRatio = hHigh / hLow;
              const visualPctDiff = ((hHigh - hLow) / hLow) * 100;
              const exaggerationRatio = visualRatio / actualRatio;

              if (visualRatio >= actualRatio * 1.2) {
                findings.push({
                  id: 'bar-zero-truncated',
                  category: 'axis_zero',
                  status: 'misleading',
                  title: 'Bar chart Y-axis does not start at zero',
                  chartSuggests: `The taller bar looks ${fmt(visualRatio)}x taller (${fmt(visualPctDiff)}% visually larger).`,
                  dataSays: `The real values only go from ${fmt(vLow)} to ${fmt(vHigh)} — an actual difference of ${fmt(actualPctDiff)}% (${fmt(actualRatio, 2)}x).`,
                  gapSummary: `Looks ${fmt(visualRatio)}x taller, but the real difference is ${fmt(actualPctDiff)}% (${fmt(exaggerationRatio)}x visual exaggeration).`,
                  friendExplanation: `When a bar chart starts at ${fmt(yMin)} instead of 0, your eyes compare the leftover tips of the bars. That makes ${fmt(vHigh)} look ${fmt(visualRatio)}x taller than ${fmt(vLow)}, even though the real gap is only ${fmt(actualPctDiff)}%.`,
                  metrics: {
                    yMin,
                    vLow,
                    vHigh,
                    visualRatio: Number(visualRatio.toFixed(2)),
                    actualPctDiff: Number(actualPctDiff.toFixed(1)),
                  },
                });
              }
            }
          } else {
            findings.push({
              id: 'bar-zero-ok',
              category: 'axis_zero',
              status: 'ok',
              title: 'Bar chart starts at zero',
              chartSuggests: 'Bar heights are proportional to their true values.',
              dataSays: `Y-axis baseline is ${fmt(yMin)} with values from ${fmt(vLow)} to ${fmt(vHigh)}.`,
              gapSummary: 'No baseline distortion (0% exaggeration).',
              friendExplanation: 'The bars start at zero, so comparing their heights gives an honest picture of the difference.',
            });
          }
        }
      }
    } else if (extracted.chartType === 'line' && extracted.yAxis.readable && extracted.yAxis.min !== null) {
      if (extracted.yAxis.min > 0 && !extracted.yAxis.isInverted) {
        findings.push({
          id: 'line-nonzero-ok',
          category: 'axis_zero',
          status: 'ok',
          title: 'Non-zero Y-axis on a line chart is fine here',
          chartSuggests: `Line chart focuses on changes between ${fmt(extracted.yAxis.min)} and ${fmt(extracted.yAxis.max ?? 0)}.`,
          dataSays: 'Line charts encode position along a scale rather than bar-length volume from zero.',
          gapSummary: 'No bar-truncation penalty applied.',
          friendExplanation:
            "Unlike bar charts, a line chart doesn't have to start at zero—you're meant to read the ups and downs rather than compare total bar height.",
        });
      }
    }
  }

  // 2. Uneven axis gaps & flipped axes
  if (extracted.readable) {
    if (extracted.yAxis.isInverted) {
      findings.push({
        id: 'y-axis-inverted',
        category: 'axis_geometry',
        status: 'misleading',
        title: 'Y-axis is flipped upside down',
        chartSuggests: 'Moving upward on the chart looks like growth, while moving down looks like a drop.',
        dataSays: `The Y-axis runs backwards (${extracted.yAxis.ticks.join(', ')}), reversing high and low values.`,
        gapSummary: 'Direction of the visual trend is 100% inverted relative to the numbers.',
        friendExplanation:
          'This chart flips the vertical axis upside down, so numbers going up actually show up as a falling line or shorter bars.',
      });
    }

    if (extracted.xOrderInverted) {
      findings.push({
        id: 'x-axis-inverted',
        category: 'axis_geometry',
        status: 'misleading',
        title: 'X-axis order is reversed',
        chartSuggests: 'Left-to-right reading implies time or progression moving forward.',
        dataSays: `Labels run backwards (${extracted.xLabels.slice(0, 4).join(' → ')}).`,
        gapSummary: 'Reverses the apparent direction of change over time.',
        friendExplanation:
          'We naturally read charts left to right as moving forward in time. Reversing the horizontal axis makes an actual drop look like growth, or vice versa.',
      });
    }

    // Check Y tick spacing mathematically
    const ticks = extracted.yAxis.ticks;
    let unevenDetected = extracted.yAxis.tickGapType === 'uneven';
    let minDiff = 0;
    let maxDiff = 0;

    if (ticks.length >= 3) {
      const diffs: number[] = [];
      for (let i = 1; i < ticks.length; i++) {
        diffs.push(Math.abs(ticks[i] - ticks[i - 1]));
      }
      const positiveDiffs = diffs.filter((d) => d > 0);
      if (positiveDiffs.length >= 2) {
        minDiff = Math.min(...positiveDiffs);
        maxDiff = Math.max(...positiveDiffs);
        // Check if log scale (constant ratio) before flagging arbitrary uneven spacing
        const ratios: number[] = [];
        if (ticks.every((t) => t > 0)) {
          for (let i = 1; i < ticks.length; i++) {
            ratios.push(ticks[i] / ticks[i - 1]);
          }
        }
        const isLogLike =
          ratios.length >= 2 && Math.max(...ratios) / Math.min(...ratios) < 1.15;
        if (!isLogLike && maxDiff / minDiff > 1.25) {
          unevenDetected = true;
        }
      }
    }

    if (unevenDetected) {
      const ratioText = minDiff > 0 ? `${fmt(maxDiff / minDiff)}x` : 'uneven';
      findings.push({
        id: 'y-axis-uneven',
        category: 'axis_geometry',
        status: 'misleading',
        title: 'Uneven gaps on the Y-axis',
        chartSuggests: 'Equal visual steps up the axis look like equal numerical jumps.',
        dataSays:
          ticks.length >= 3
            ? `Tick steps vary from ${fmt(minDiff)} up to ${fmt(maxDiff)} (${ticks.join(', ')}).`
            : 'The vertical axis intervals are unevenly spaced.',
        gapSummary: `Equal vertical distance packs ${ratioText} as much change into some intervals as others.`,
        friendExplanation:
          minDiff > 0
            ? `The gridlines look evenly spaced, but some steps jump by ${fmt(minDiff)} while others jump by ${fmt(maxDiff)}. That squishes big changes or stretches small ones.`
            : 'The vertical gridlines do not increase by a steady step, which warps how steep the changes look.',
      });
    }

    // Check X-axis uneven time spacing
    let xUneven = extracted.xGapType === 'uneven';
    let xGapDetail = '';
    if (extracted.xIsDateOrTime && extracted.xLabels.length >= 3) {
      const parsedDates = extracted.xLabels.map((l) => parseDateTimestamp(l));
      if (parsedDates.every((d): d is number => d !== null)) {
        const dayDiffs: number[] = [];
        for (let i = 1; i < parsedDates.length; i++) {
          dayDiffs.push(Math.abs(parsedDates[i] - parsedDates[i - 1]) / (1000 * 60 * 60 * 24));
        }
        const pos = dayDiffs.filter((d) => d > 0);
        if (pos.length >= 2) {
          const minDays = Math.min(...pos);
          const maxDays = Math.max(...pos);
          if (maxDays / minDays > 1.65) {
            xUneven = true;
            xGapDetail = `Time gaps range from ${Math.round(minDays)} days to ${Math.round(maxDays)} days across equal visual spacing (${fmt(maxDays / minDays)}x gap mismatch).`;
          }
        }
      }
    }

    if (xUneven) {
      findings.push({
        id: 'x-axis-uneven',
        category: 'axis_geometry',
        status: 'misleading',
        title: 'Uneven time gaps along the horizontal axis',
        chartSuggests: 'Each step to the right represents the same amount of time.',
        dataSays: xGapDetail || `Skipped time periods are plotted side by side (${extracted.xLabels.join(', ')}).`,
        gapSummary: xGapDetail || 'Unequal time intervals are drawn at equal horizontal width.',
        friendExplanation:
          'Some dates or periods were skipped while keeping the spacing between points identical, which makes slow changes over years look just as sudden as a single month.',
      });
    }
  }

  // 3. Dual Y-axes check
  if (extracted.readable && extracted.secondaryYAxis?.present) {
    let corrText = '';
    let rVal: number | null = null;

    const s1 =
      usedCsv && fullCsvSeries.length >= 3
        ? fullCsvSeries.map((r) => r.value)
        : (extracted.series[0]?.values ?? []).filter((v): v is number => v !== null);
    const s2 =
      usedCsv && mapping.secondaryYColumn && fullCsvSeries.every((r) => r.secondaryValue !== null)
        ? fullCsvSeries.map((r) => r.secondaryValue as number)
        : (extracted.series[1]?.values ?? []).filter((v): v is number => v !== null);

    if (s1.length >= 3 && s2.length >= 3) {
      rVal = pearsonCorrelation(s1, s2);
      if (rVal !== null) {
        corrText = `Actual correlation between the two series is r = ${rVal.toFixed(2)} (R² = ${(rVal * rVal * 100).toFixed(0)}%).`;
      }
    }

    const leftSpan =
      extracted.yAxis.max !== null && extracted.yAxis.min !== null
        ? Math.abs(extracted.yAxis.max - extracted.yAxis.min)
        : null;
    const rightSpan =
      extracted.secondaryYAxis.max !== null && extracted.secondaryYAxis.min !== null
        ? Math.abs(extracted.secondaryYAxis.max - extracted.secondaryYAxis.min)
        : null;
    const scaleNote =
      leftSpan && rightSpan && rightSpan > 0
        ? `Left axis spans ${fmt(leftSpan)} while right axis spans ${fmt(rightSpan)} (${fmt(Math.max(leftSpan, rightSpan) / Math.min(leftSpan, rightSpan))}x scale difference).`
        : 'Two independent vertical scales share the same plot area.';

    findings.push({
      id: 'dual-y-axis',
      category: 'dual_axis',
      status: 'misleading',
      title: 'Two Y-axes can fake a relationship',
      chartSuggests: 'The two lines move together or cross at a meaningful point.',
      dataSays: corrText ? `${scaleNote} ${corrText}` : scaleNote,
      gapSummary:
        rVal !== null && Math.abs(rVal) < 0.65
          ? `Correlation is weak (r = ${rVal.toFixed(2)}), even though the two scales are aligned visually.`
          : 'Any intersection or parallel slope depends entirely on how the two axes were stretched or shifted.',
      friendExplanation:
        rVal !== null && Math.abs(rVal) < 0.65
          ? `By putting two different scales on the left and right, you can slide and stretch the lines to make unrelated numbers look connected. The actual correlation here is only r = ${rVal.toFixed(2)}.`
          : 'With two separate Y-axes, wherever the lines cross or track each other is a choice of axis limits, not proof of a real link.',
      metrics: rVal !== null ? { pearsonR: Number(rVal.toFixed(3)) } : undefined,
    });
  }

  // 4. Cherry-picked date range (ONLY when CSV has more data than chart shows)
  if (csv && csv.rowCount > 0 && mapping.yColumn) {
    const datedCsv = fullCsvSeries.filter((r) => r.dateMs !== null);
    if (datedCsv.length > 2 && (extracted.xIsDateOrTime || datedCsv.length > extracted.xLabels.length)) {
      const chartDates = extracted.xLabels
        .map((l) => parseDateTimestamp(l))
        .filter((d): d is number => d !== null);
      const startMs =
        parseDateTimestamp(extracted.xDateStart) ??
        (chartDates.length > 0 ? Math.min(...chartDates) : null);
      const endMs =
        parseDateTimestamp(extracted.xDateEnd) ??
        (chartDates.length > 0 ? Math.max(...chartDates) : null);

      if (startMs !== null && endMs !== null && datedCsv.length > Math.max(2, extracted.xLabels.length)) {
        const inChartWindow = datedCsv.filter(
          (r) => (r.dateMs as number) >= startMs && (r.dateMs as number) <= endMs
        );
        const hiddenRows = datedCsv.length - inChartWindow.length;

        if (hiddenRows > 0 && inChartWindow.length >= 2) {
          const chartFirst = inChartWindow[0].value;
          const chartLast = inChartWindow[inChartWindow.length - 1].value;
          const fullFirst = datedCsv[0].value;
          const fullLast = datedCsv[datedCsv.length - 1].value;

          const chartPct = chartFirst !== 0 ? ((chartLast - chartFirst) / Math.abs(chartFirst)) * 100 : 0;
          const fullPct = fullFirst !== 0 ? ((fullLast - fullFirst) / Math.abs(fullFirst)) * 100 : 0;
          const gapPP = Math.abs(chartPct - fullPct);
          const omittedShare = (hiddenRows / datedCsv.length) * 100;

          if (
            Math.sign(chartPct) !== Math.sign(fullPct) ||
            gapPP >= 15 ||
            omittedShare >= 25
          ) {
            findings.push({
              id: 'date-cherry-pick',
              category: 'date_range',
              status: 'misleading',
              title: 'Date range looks cherry-picked from a wider dataset',
              chartSuggests: `Showing ${inChartWindow.length} points (${inChartWindow[0].label} to ${inChartWindow[inChartWindow.length - 1].label}), a ${chartPct >= 0 ? '+' : ''}${fmt(chartPct)}% change.`,
              dataSays: `The full CSV has ${datedCsv.length} points (${datedCsv[0].label} to ${datedCsv[datedCsv.length - 1].label}), where the overall change is ${fullPct >= 0 ? '+' : ''}${fmt(fullPct)}%.`,
              gapSummary: `${hiddenRows} of ${datedCsv.length} periods (${fmt(omittedShare)}%) were left out — shifting the apparent change by ${fmt(gapPP)} percentage points.`,
              friendExplanation: `The chart zooms in on ${inChartWindow[0].label} through ${inChartWindow[inChartWindow.length - 1].label}, where the line moved ${chartPct >= 0 ? 'up' : 'down'} ${fmt(Math.abs(chartPct))}%. When you include all ${datedCsv.length} periods in your CSV, the overall change is ${fullPct >= 0 ? '+' : ''}${fmt(fullPct)}%.`,
              metrics: {
                chartPoints: inChartWindow.length,
                csvPoints: datedCsv.length,
                hiddenRows,
                chartPct: Number(chartPct.toFixed(1)),
                fullPct: Number(fullPct.toFixed(1)),
              },
            });
          } else {
            findings.push({
              id: 'date-range-ok',
              category: 'date_range',
              status: 'ok',
              title: 'Shown date range matches the full CSV trend',
              chartSuggests: `Chart covers ${inChartWindow[0].label} to ${inChartWindow[inChartWindow.length - 1].label} (${chartPct >= 0 ? '+' : ''}${fmt(chartPct)}%).`,
              dataSays: `Full CSV (${datedCsv.length} periods) moves ${fullPct >= 0 ? '+' : ''}${fmt(fullPct)}%.`,
              gapSummary: `${hiddenRows} extra CSV rows exist, but the overall trend stays within ${fmt(gapPP)} percentage points.`,
              friendExplanation: `Even though your CSV has ${hiddenRows} extra rows outside the chart, the bigger picture tells basically the same story.`,
            });
          }
        }
      }
    }
  } else if (extracted.xIsDateOrTime && combinedClaim.toLowerCase().match(/\b(all time|ever|history|overall|past decade)\b/)) {
    findings.push({
      id: 'date-range-unverifiable',
      category: 'date_range',
      status: 'unverifiable',
      title: "I can't verify if the date range was cherry-picked",
      chartSuggests: `Claim speaks about a broad timeframe, while the chart shows ${extracted.xLabels.length} points.`,
      dataSays: 'No source CSV with earlier or later dates was provided.',
      gapSummary: "I can't verify completeness without the full source CSV.",
      friendExplanation:
        "I can't verify whether earlier or later dates were left out because there's no source CSV to check against.",
    });
  }

  // 5. Percentages, Pie sum == 100%, and Percent vs Percentage Points
  if (extracted.readable && extracted.chartType === 'pie' && extractedValues.length >= 2) {
    const isPercentPie =
      extracted.yAxis.unit === '%' ||
      extracted.series[0]?.displayedLabels?.some((l) => l.includes('%')) ||
      extracted.pieSumClaimed !== null ||
      extractedValues.every((v) => v >= 0 && v <= 100);

    if (isPercentPie) {
      const sum = extractedValues.reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 100) > 1.5) {
        findings.push({
          id: 'pie-sum-mismatch',
          category: 'percentage_math',
          status: 'misleading',
          title: 'Pie chart slices do not add up to 100%',
          chartSuggests: 'A pie chart tells readers the slices represent a complete 100% whole.',
          dataSays: `The slice values add up to ${fmt(sum)}%, not 100%.`,
          gapSummary: `Total is off by ${sum > 100 ? '+' : ''}${fmt(sum - 100)} percentage points.`,
          friendExplanation: `Every pie chart implies all pieces add up to 100%. Here the numbers add up to ${fmt(sum)}%, so either slices overlap, something was left out, or the percentages are wrong.`,
          metrics: { pieSum: Number(sum.toFixed(1)) },
        });
      } else {
        findings.push({
          id: 'pie-sum-ok',
          category: 'percentage_math',
          status: 'ok',
          title: 'Pie chart slices add up to 100%',
          chartSuggests: 'Slices represent parts of a complete whole.',
          dataSays: `Slice values sum to ${fmt(sum)}%.`,
          gapSummary: '0 percentage-point error.',
          friendExplanation: `The slices total ${fmt(sum)}%, which properly adds up to a whole pie.`,
        });
      }
    }
  }

  // Check chart values vs raw CSV numbers (or CSV percentage column)
  if (usedCsv && extracted.readable && points.length >= 2) {
    const csvTotal = fullCsvSeries.reduce((sum, r) => sum + Math.max(0, r.value), 0);
    const chartLooksPercent =
      extracted.yAxis.unit === '%' ||
      extracted.series[0]?.displayedLabels?.some((l) => l.includes('%'));

    if (chartLooksPercent && csvTotal > 0 && extracted.chartType === 'pie') {
      const mismatches: string[] = [];
      let maxGap = 0;
      for (const p of points) {
        if (p.csvVal !== null && p.chartVal !== null) {
          const trueShare = (p.csvVal / csvTotal) * 100;
          const diff = Math.abs(p.chartVal - trueShare);
          if (diff > 1.5) {
            maxGap = Math.max(maxGap, diff);
            mismatches.push(`${p.label}: chart shows ${fmt(p.chartVal)}% vs ${fmt(trueShare)}% in CSV`);
          }
        }
      }
      if (mismatches.length > 0) {
        findings.push({
          id: 'csv-percent-mismatch',
          category: 'percentage_math',
          status: 'misleading',
          title: "Chart percentages don't match the raw CSV numbers",
          chartSuggests: `Chart reports percentages directly (${mismatches[0]}).`,
          dataSays: `Calculating shares from the raw CSV totals gives different percentages (${mismatches.slice(0, 2).join('; ')}).`,
          gapSummary: `Largest discrepancy is ${fmt(maxGap)} percentage points.`,
          friendExplanation: `I calculated each share straight from your raw CSV numbers, and they don't line up with what's printed on the chart — off by up to ${fmt(maxGap)} percentage points.`,
        });
      }
    } else if (mapping.percentageColumn && csv) {
      // Compare chart values against CSV percentage column OR raw CSV column
      const pctMismatches: string[] = [];
      let maxDiff = 0;
      for (let i = 0; i < extracted.xLabels.length; i++) {
        const lbl = extracted.xLabels[i];
        const chartVal = extracted.series[0]?.values?.[i];
        if (chartVal === null || chartVal === undefined) continue;
        const row = csv.rows.find(
          (r) => mapping.xColumn && normalizeToken(r[mapping.xColumn] ?? '') === normalizeToken(lbl)
        );
        if (!row) continue;
        const csvPct = parseNumericCell(row[mapping.percentageColumn]);
        if (csvPct !== null && Math.abs(chartVal - csvPct) > 1.5) {
          const diff = Math.abs(chartVal - csvPct);
          maxDiff = Math.max(maxDiff, diff);
          pctMismatches.push(`${lbl}: chart ${fmt(chartVal)} vs CSV ${fmt(csvPct)}`);
        }
      }
      if (pctMismatches.length > 0) {
        findings.push({
          id: 'csv-pct-col-mismatch',
          category: 'percentage_math',
          status: 'misleading',
          title: "Chart numbers don't match the CSV percentage column",
          chartSuggests: pctMismatches[0],
          dataSays: `CSV column "${mapping.percentageColumn}" disagrees on ${pctMismatches.length} item(s).`,
          gapSummary: `Off by up to ${fmt(maxDiff)} percentage points.`,
          friendExplanation: `Checking the chart labels against "${mapping.percentageColumn}" in your CSV shows a mismatch of up to ${fmt(maxDiff)} percentage points.`,
        });
      }
    } else if (
      !chartLooksPercent &&
      matchedCsvValues.length >= 2 &&
      extractedValues.length === matchedCsvValues.length
    ) {
      // Check raw numeric mismatch between image and CSV
      let maxRelGap = 0;
      let badPair = '';
      for (const p of points) {
        if (p.csvVal !== null && p.chartVal !== null && p.csvVal !== 0) {
          const rel = (Math.abs(p.chartVal - p.csvVal) / Math.abs(p.csvVal)) * 100;
          if (rel > 3 && Math.abs(p.chartVal - p.csvVal) > 0.5) {
            if (rel > maxRelGap) {
              maxRelGap = rel;
              badPair = `${p.label}: chart shows ${fmt(p.chartVal)} vs CSV ${fmt(p.csvVal)}`;
            }
          }
        }
      }
      if (maxRelGap > 3) {
        findings.push({
          id: 'csv-raw-mismatch',
          category: 'percentage_math',
          status: 'misleading',
          title: "Chart values don't match the source CSV",
          chartSuggests: badPair,
          dataSays: `Source CSV column "${mapping.yColumn}" contains different numbers.`,
          gapSummary: `Values differ by up to ${fmt(maxRelGap)}%.`,
          friendExplanation: `When I lined up the chart with "${mapping.yColumn}" in your CSV, the numbers didn't match (${badPair}).`,
        });
      }
    }
  }

  // Check claim percentages AND "percent" vs "percentage points"
  if (activeValues.length >= 2) {
    const first = activeValues[0];
    const last = activeValues[activeValues.length - 1];
    const actualAbsDiff = last - first;
    const actualRelPct = first !== 0 ? ((last - first) / Math.abs(first)) * 100 : null;
    const isRateSeries = extracted.yAxis.unit === '%';

    // Catch "percent" vs "percentage points" confusion
    if (isRateSeries && claimIntent.usesPercentWord && claimIntent.claimedPctChange !== null && actualRelPct !== null) {
      const claimedVal = claimIntent.claimedPctChange;
      // If user said "rose 2%" when rate went from 4% to 6% (2 percentage points, 50% relative)
      if (
        Math.abs(claimedVal - actualAbsDiff) <= 0.6 &&
        Math.abs(claimedVal - actualRelPct) > 5
      ) {
        findings.push({
          id: 'percent-vs-pp',
          category: 'percentage_math',
          status: 'misleading',
          title: '"Percent" used instead of "percentage points"',
          chartSuggests: `Claim says it changed by ${fmt(claimedVal)}% (a ${fmt(claimedVal)}% relative change).`,
          dataSays: `The rate moved from ${fmt(first)}% to ${fmt(last)}% — that is ${fmt(actualAbsDiff)} percentage points, which is a ${actualRelPct >= 0 ? '+' : ''}${fmt(actualRelPct)}% relative change.`,
          gapSummary: `Confuses ${fmt(actualAbsDiff)} percentage points with a ${fmt(actualRelPct)}% relative jump (${fmt(Math.abs(actualRelPct - claimedVal))} points apart).`,
          friendExplanation: `Moving from ${fmt(first)}% to ${fmt(last)}% is a rise of ${fmt(actualAbsDiff)} percentage points—not ${fmt(claimedVal)}%. In relative terms, that's actually a ${fmt(Math.abs(actualRelPct))}% ${actualRelPct >= 0 ? 'increase' : 'drop'}.`,
        });
      } else if (Math.abs(claimedVal - actualRelPct) > 8) {
        findings.push({
          id: 'claim-pct-mismatch',
          category: 'percentage_math',
          status: 'misleading',
          title: "Claimed percentage doesn't match the data",
          chartSuggests: `Claim states a ${claimedVal >= 0 ? '+' : ''}${fmt(claimedVal)}% change.`,
          dataSays: `The numbers move from ${fmt(first)}% to ${fmt(last)}% (${actualAbsDiff >= 0 ? '+' : ''}${fmt(actualAbsDiff)} percentage points, or ${actualRelPct >= 0 ? '+' : ''}${fmt(actualRelPct)}% relative).`,
          gapSummary: `Claim is off by ${fmt(Math.abs(claimedVal - actualRelPct))} percentage points from the relative change.`,
          friendExplanation: `The headline claims ${fmt(Math.abs(claimedVal))}%, while the actual data goes from ${fmt(first)}% to ${fmt(last)}% (${fmt(actualAbsDiff)} percentage points / ${fmt(actualRelPct)}% relative).`,
        });
      }
    } else if (claimIntent.claimedPctChange !== null && actualRelPct !== null) {
      // General "doubled" / "up 50%" check
      const claimed = claimIntent.claimedPctChange;
      // Also check full CSV range if CSV exists
      const fullFirst = fullCsvSeries.length >= 2 ? fullCsvSeries[0].value : first;
      const fullLast = fullCsvSeries.length >= 2 ? fullCsvSeries[fullCsvSeries.length - 1].value : last;
      const fullRelPct = fullFirst !== 0 ? ((fullLast - fullFirst) / Math.abs(fullFirst)) * 100 : actualRelPct;

      const bestMatchDiff = Math.min(Math.abs(claimed - actualRelPct), Math.abs(claimed - fullRelPct));
      if (bestMatchDiff > 10) {
        const refFirst = fullCsvSeries.length >= 2 ? fullFirst : first;
        const refLast = fullCsvSeries.length >= 2 ? fullLast : last;
        const refPct = fullCsvSeries.length >= 2 ? fullRelPct : actualRelPct;
        const realMult = refFirst !== 0 ? refLast / refFirst : 0;

        findings.push({
          id: 'claim-math-mismatch',
          category: 'percentage_math',
          status: 'misleading',
          title: "Claimed change doesn't match the numbers",
          chartSuggests: claimIntent.claimedMultiplier
            ? `Claim says the metric ${claimIntent.claimedMultiplier === 2 ? 'doubled' : `${claimIntent.claimedMultiplier}x'd`} (${claimed >= 0 ? '+' : ''}${fmt(claimed)}%).`
            : `Claim states a ${claimed >= 0 ? '+' : ''}${fmt(claimed)}% change.`,
          dataSays: `The data moves from ${fmt(refFirst)} to ${fmt(refLast)}, which is ${refPct >= 0 ? '+' : ''}${fmt(refPct)}% (${fmt(realMult, 2)}x).`,
          gapSummary: `Claimed ${claimed >= 0 ? '+' : ''}${fmt(claimed)}% vs. actual ${refPct >= 0 ? '+' : ''}${fmt(refPct)}% — off by ${fmt(Math.abs(claimed - refPct))} percentage points.`,
          friendExplanation: `The claim says ${claimIntent.claimedMultiplier === 2 ? 'it doubled (+100%)' : `${fmt(claimed)}%`}, but going from ${fmt(refFirst)} to ${fmt(refLast)} is actually ${refPct >= 0 ? 'up' : 'down'} ${fmt(Math.abs(refPct))}%.`,
          metrics: {
            claimedPct: Number(claimed.toFixed(1)),
            actualPct: Number(refPct.toFixed(1)),
          },
        });
      }
    }
  } else if (claimIntent.claimedPctChange !== null && !extracted.readable && !usedCsv) {
    findings.push({
      id: 'claim-unverifiable',
      category: 'verification_limit',
      status: 'unverifiable',
      title: "I can't verify the claim against the numbers",
      chartSuggests: `Claim makes a numerical assertion ("${userClaim || extracted.extractedClaimInImage}").`,
      dataSays: 'Neither readable chart values nor a source CSV are available.',
      gapSummary: "I can't verify this without readable numbers.",
      friendExplanation:
        "I can't verify whether that claim matches reality because I don't have readable chart numbers or a CSV file to check.",
    });
  }

  // 6. 3D effects & scaled icon area exaggeration
  if (extracted.readable && extracted.has3DEffect) {
    findings.push({
      id: '3d-distortion',
      category: 'visual_distortion',
      status: 'misleading',
      title: '3D perspective skews sizes and proportions',
      chartSuggests: 'Front bars or foreground pie slices look larger and heavier than back ones.',
      dataSays: '3D depth and tilt add perspective distortion that has nothing to do with the underlying numbers.',
      gapSummary: 'Tilted 3D geometry warps visual area and height comparisons.',
      friendExplanation:
        'Adding 3D tilt makes whatever sits in the foreground look bigger than items in the back, even when their numbers are close.',
    });
  }

  if (extracted.readable && extracted.usesScaledIcons) {
    let iconText = 'Scaling icons in both width and height squares the visual area difference.';
    let gapText = 'Visual area scales as the square of the data ratio (r²).';
    if (activeValues.length >= 2 && Math.min(...activeValues) > 0) {
      const minV = Math.min(...activeValues);
      const maxV = Math.max(...activeValues);
      const r = maxV / minV;
      const areaR = r * r;
      iconText = `Values increase by ${fmt(r, 2)}x (${fmt(minV)} to ${fmt(maxV)}), so scaling icon width and height together makes the larger icon ${fmt(areaR, 1)}x bigger in area.`;
      gapText = `Real ratio is ${fmt(r, 2)}x, but icon area looks ${fmt(areaR, 1)}x larger.`;
    }
    findings.push({
      id: 'scaled-icons',
      category: 'visual_distortion',
      status: 'misleading',
      title: 'Scaled icons exaggerate differences by area',
      chartSuggests: 'Larger icon looks dramatically bigger than the smaller one.',
      dataSays: iconText,
      gapSummary: gapText,
      friendExplanation:
        'When a chart makes an icon twice as tall AND twice as wide to show a 2x number, the picture takes up 4x the space on screen—making the gap look way bigger than it is.',
    });
  }

  // 7. Unsupported conclusions: correlation != causation & tiny sample size
  if (claimIntent.hasCausalClaim) {
    findings.push({
      id: 'causal-claim',
      category: 'unsupported_claim',
      status: 'misleading',
      title: 'Claim jumps from correlation to causation',
      chartSuggests: `Claim asserts a cause-and-effect link ("${claimIntent.causalPhrase?.trim()}").`,
      dataSays: 'A chart or CSV only shows that two numbers appeared or moved together, not that one caused the other.',
      gapSummary: 'Causal proof requires controlled experiments or confounder checks not present in the chart.',
      friendExplanation:
        `The claim says one thing "${claimIntent.causalPhrase?.trim()}" the other, but a chart alone only shows they happened together—it can't rule out outside factors or coincidence.`,
    });
  }

  const pointCount = usedCsv ? fullCsvSeries.length : extracted.xLabels.length;
  const effectiveSampleCount =
    extracted.sampleSizeMentioned !== null && extracted.sampleSizeMentioned > 0
      ? Math.min(extracted.sampleSizeMentioned, pointCount || extracted.sampleSizeMentioned)
      : pointCount;

  if (claimIntent.hasBroadTrendClaim && effectiveSampleCount > 0 && effectiveSampleCount <= 4) {
    findings.push({
      id: 'small-sample-trend',
      category: 'unsupported_claim',
      status: 'misleading',
      title: 'Big trend claimed from very few data points',
      chartSuggests: 'Claim describes a broad, established trend.',
      dataSays: `Only n = ${effectiveSampleCount} data point(s) support this chart.`,
      gapSummary: `Drawing a sweeping trend from ${effectiveSampleCount} point(s) is too small a sample to rule out noise.`,
      friendExplanation:
        `The claim talks about a big trend, but there are only ${effectiveSampleCount} data points here—nowhere near enough to know if it's a real pattern or random noise.`,
      metrics: { sampleSize: effectiveSampleCount },
    });
  }

  // Determine overall verdict
  const hasMisleading = findings.some((f) => f.status === 'misleading');
  const hasUnverifiable = findings.some((f) => f.status === 'unverifiable');
  const hasOk = findings.some((f) => f.status === 'ok');

  let overallVerdict: AuditResult['overallVerdict'] = 'honest';
  if (hasMisleading) {
    overallVerdict = 'misleading';
  } else if (!extracted.readable || (hasUnverifiable && !hasOk)) {
    overallVerdict = 'unverifiable';
  } else {
    overallVerdict = 'honest';
  }

  const issueCount = findings.filter((f) => f.status === 'misleading').length;
  let headlineSummary = '';
  if (overallVerdict === 'misleading') {
    headlineSummary = `Found ${issueCount} issue${issueCount === 1 ? '' : 's'} where the chart or claim gives a misleading impression.`;
  } else if (overallVerdict === 'unverifiable') {
    if (!extracted.readable && extracted.unreadableReason === 'No chart image uploaded.' && usedCsv) {
      headlineSummary = `Checked your CSV (${fullCsvSeries.length} rows); upload a chart image to verify visual axes too.`;
    } else if (findings.some((f) => f.id === 'csv-label-mismatch')) {
      headlineSummary = "Your CSV didn't match the labels in the chart image—check the column mapping or see the CSV plot below.";
    } else {
      headlineSummary = "I can't verify this chart reliably with what's uploaded.";
    }
  } else {
    headlineSummary = 'No misleading tricks found—the chart matches the numbers fairly.';
  }

  const honestChart = buildHonestChart(extracted, csv, mapping, fullCsvSeries);

  return {
    overallVerdict,
    headlineSummary,
    extractedChart: extracted,
    findings,
    honestChart,
    usedCsv,
    appliedMapping: mapping,
  };
}
