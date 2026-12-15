import type { ColumnMapping, ExtractedChart, ParsedCsv } from './types.ts';

function detectDelimiter(sampleText: string): string {
  const candidates = [',', ';', '\t', '|'];
  const lines = sampleText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .slice(0, 5);

  if (lines.length === 0) return ',';

  let bestDelimiter = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = lines.map((line) => {
      let count = 0;
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (!inQuotes && ch === delim) count++;
      }
      return count;
    });

    const minCount = Math.min(...counts);
    const totalCount = counts.reduce((a, b) => a + b, 0);
    // Prefer delimiters that appear consistently across lines
    const score = minCount > 0 ? totalCount + minCount * 10 : totalCount;
    if (totalCount > 0 && score > bestScore) {
      bestScore = score;
      bestDelimiter = delim;
    }
  }

  return bestDelimiter;
}

/**
 * Splits a CSV/TSV/semicolon-delimited string into rows while respecting quoted fields and BOM.
 */
function parseCsvLines(raw: string): string[][] {
  const stripped = raw.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(stripped);
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  const normalized = stripped.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField !== '' || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell !== '')) {
      rows.push(currentRow);
    }
  }

  return rows;
}

export function parseNumericCell(value: string | undefined | null): number | null {
  if (value === undefined || value === null) return null;
  let trimmed = value.trim();
  if (!trimmed) return null;

  // Handle accounting negatives like "(1,234.50)"
  let isAccountingNeg = false;
  if (/^\(.*\)$/.test(trimmed)) {
    isAccountingNeg = true;
    trimmed = trimmed.slice(1, -1).trim();
  }

  // Strip common currency symbols, commas, spaces, and trailing percent sign
  const cleaned = trimmed.replace(/[$€£¥,\s%]/g, '');
  const match = cleaned.match(/^([-+]?(?:\d+(?:\.\d+)?|\.\d+))([kKmMbB])?$/);
  if (!match) {
    return null;
  }

  let num = Number(match[1]);
  if (!Number.isFinite(num)) return null;

  const suffix = match[2]?.toLowerCase();
  if (suffix === 'k') num *= 1_000;
  else if (suffix === 'm') num *= 1_000_000;
  else if (suffix === 'b') num *= 1_000_000_000;

  if (isAccountingNeg && num > 0) {
    num = -num;
  }

  return num;
}

const MONTH_MAP: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

/**
 * Parses common chart/CSV date strings deterministically into UTC timestamp ms.
 */
export function parseDateTimestamp(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const ymd = s.match(/^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]) - 1;
    const day = ymd[3] ? Number(ymd[3]) : 1;
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      return Date.UTC(year, month, day);
    }
  }

  // MM/DD/YYYY or DD/MM/YYYY (treat US MM/DD/YYYY when first <= 12, else DD/MM/YYYY)
  const mdy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (mdy) {
    const a = Number(mdy[1]);
    const b = Number(mdy[2]);
    const year = Number(mdy[3]);
    const month = a <= 12 ? a - 1 : b - 1;
    const day = a <= 12 ? b : a;
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      return Date.UTC(year, month, day);
    }
  }

  // Q1 2024 or 2024 Q1
  const q1 = s.match(/^Q([1-4])\s*[-/]?\s*(\d{4})$/i);
  if (q1) {
    return Date.UTC(Number(q1[2]), (Number(q1[1]) - 1) * 3, 1);
  }
  const q2 = s.match(/^(\d{4})\s*[-/]?\s*Q([1-4])$/i);
  if (q2) {
    return Date.UTC(Number(q2[1]), (Number(q2[2]) - 1) * 3, 1);
  }

  // "Jan 2024" or "January 2024" or "2024 Jan" or "Jan-24"
  const mYear = s.match(/^([A-Za-z]+)\s*[-/]?\s*(\d{4})$/);
  if (mYear) {
    const m = MONTH_MAP[mYear[1].toLowerCase()];
    if (m !== undefined) {
      return Date.UTC(Number(mYear[2]), m, 1);
    }
  }
  const yearM = s.match(/^(\d{4})\s*[-/]?\s*([A-Za-z]+)$/);
  if (yearM) {
    const m = MONTH_MAP[yearM[2].toLowerCase()];
    if (m !== undefined) {
      return Date.UTC(Number(yearM[1]), m, 1);
    }
  }

  // Plain 4-digit year (1900..2100)
  if (/^(19|20|21)\d{2}$/.test(s)) {
    return Date.UTC(Number(s), 0, 1);
  }

  // Fallback native Date parse only if it looks date-like (contains separator or month word)
  if (/[-/]/.test(s) || Object.keys(MONTH_MAP).some((m) => s.toLowerCase().includes(m))) {
    const parsed = Date.parse(s);
    if (!Number.isNaN(parsed)) return parsed;
  }

  return null;
}

export function parseCsv(raw: string): ParsedCsv {
  const matrix = parseCsvLines(raw);
  if (matrix.length < 2) {
    return {
      headers: matrix[0] ?? [],
      rows: [],
      numericColumns: [],
      dateColumns: [],
      textColumns: matrix[0] ?? [],
      rowCount: 0,
    };
  }

  const headers = matrix[0].map((h, idx) => h || `Column_${idx + 1}`);
  const rows: Array<Record<string, string>> = [];

  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = cells[c] ?? '';
    }
    rows.push(obj);
  }

  const numericColumns: string[] = [];
  const dateColumns: string[] = [];
  const textColumns: string[] = [];

  for (const header of headers) {
    const nonEmpty = rows.map((row) => row[header]).filter((v) => v !== '');
    if (nonEmpty.length === 0) {
      textColumns.push(header);
      continue;
    }

    const dateHits = nonEmpty.filter((v) => parseDateTimestamp(v) !== null).length;
    const numHits = nonEmpty.filter((v) => parseNumericCell(v) !== null).length;

    const headerLower = header.toLowerCase();
    const looksDateHeader =
      headerLower.includes('date') ||
      headerLower.includes('month') ||
      headerLower.includes('year') ||
      headerLower.includes('quarter') ||
      headerLower.includes('week') ||
      headerLower.includes('time') ||
      headerLower.includes('period');

    if (
      (looksDateHeader && dateHits / nonEmpty.length >= 0.5) ||
      (dateHits / nonEmpty.length >= 0.7 && numHits < dateHits)
    ) {
      dateColumns.push(header);
    } else if (numHits / nonEmpty.length >= 0.4) {
      numericColumns.push(header);
    } else if (dateHits / nonEmpty.length >= 0.6) {
      dateColumns.push(header);
    } else {
      textColumns.push(header);
    }
  }

  return {
    headers,
    rows,
    numericColumns,
    dateColumns,
    textColumns,
    rowCount: rows.length,
  };
}

function normalizeToken(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Deterministically maps CSV columns to chart axes using label overlap and header similarity.
 */
export function autoMatchColumns(
  csv: ParsedCsv,
  extracted?: Partial<ExtractedChart> | null
): ColumnMapping {
  if (csv.headers.length === 0 || csv.rowCount === 0) {
    return {
      xColumn: null,
      yColumn: null,
      secondaryYColumn: null,
      dateColumn: null,
      percentageColumn: null,
    };
  }

  const dateColumn = csv.dateColumns[0] ?? null;

  // Match X column by checking which column's values overlap best with extracted xLabels
  let xColumn: string | null = null;
  if (extracted?.xLabels && extracted.xLabels.length > 0) {
    const targetLabels = new Set(extracted.xLabels.map(normalizeToken).filter(Boolean));
    let bestScore = -1;
    for (const h of csv.headers) {
      if (csv.numericColumns.includes(h) && !csv.dateColumns.includes(h)) continue;
      let hits = 0;
      for (const row of csv.rows) {
        if (targetLabels.has(normalizeToken(row[h] ?? ''))) {
          hits++;
        }
      }
      if (hits > bestScore && hits > 0) {
        bestScore = hits;
        xColumn = h;
      }
    }
  }
  if (!xColumn) {
    xColumn = dateColumn ?? csv.textColumns[0] ?? csv.headers[0] ?? null;
  }

  // Identify percentage column if present
  const percentageColumn =
    csv.numericColumns.find((h) => {
      const lower = h.toLowerCase();
      if (lower.includes('pct') || lower.includes('percent') || lower.includes('share') || lower.includes('%')) {
        return true;
      }
      const sample = csv.rows.slice(0, 10).some((r) => (r[h] ?? '').includes('%'));
      return sample;
    }) ?? null;

  // Match primary Y column
  const candidateNums = csv.numericColumns.filter((c) => c !== xColumn);
  let yColumn: string | null = null;

  if (extracted?.series?.[0]?.name) {
    const seriesNorm = normalizeToken(extracted.series[0].name);
    if (seriesNorm) {
      yColumn =
        candidateNums.find((h) => {
          const hn = normalizeToken(h);
          return hn === seriesNorm || hn.includes(seriesNorm) || seriesNorm.includes(hn);
        }) ?? null;
    }
  }

  if (!yColumn && extracted?.series?.[0]?.values) {
    const targetVals = extracted.series[0].values.filter((v): v is number => v !== null);
    if (targetVals.length > 0) {
      let bestCol: string | null = null;
      let bestHits = 0;
      for (const col of candidateNums) {
        const colNums = csv.rows.map((r) => parseNumericCell(r[col])).filter((v): v is number => v !== null);
        let hits = 0;
        for (const tv of targetVals) {
          if (colNums.some((cv) => Math.abs(cv - tv) <= Math.max(0.5, Math.abs(tv) * 0.03))) {
            hits++;
          }
        }
        if (hits > bestHits) {
          bestHits = hits;
          bestCol = col;
        }
      }
      if (bestHits > 0) {
        yColumn = bestCol;
      }
    }
  }

  if (!yColumn) {
    yColumn = candidateNums[0] ?? csv.headers.find((h) => h !== xColumn) ?? null;
  }

  // Secondary Y column if chart has secondary axis or second series
  let secondaryYColumn: string | null = null;
  const remainingNums = candidateNums.filter((c) => c !== yColumn);
  if (extracted?.secondaryYAxis?.present || (extracted?.series && extracted.series.length > 1)) {
    if (extracted?.series?.[1]?.name) {
      const secNorm = normalizeToken(extracted.series[1].name);
      if (secNorm) {
        secondaryYColumn =
          remainingNums.find((h) => {
            const hn = normalizeToken(h);
            return hn === secNorm || hn.includes(secNorm) || secNorm.includes(hn);
          }) ?? null;
      }
    }
    if (!secondaryYColumn) {
      secondaryYColumn = remainingNums[0] ?? null;
    }
  }

  return {
    xColumn,
    yColumn,
    secondaryYColumn,
    dateColumn,
    percentageColumn,
  };
}
