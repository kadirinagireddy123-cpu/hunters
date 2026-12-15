import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  HelpCircle,
  Image as ImageIcon,
  Play,
  RotateCcw,
} from 'lucide-react';
import { HonestChartView } from './components/HonestChartView.tsx';
import { SAMPLE_CHARTS, type SampleChartCase } from './data/sampleCharts.ts';
import { runDeterministicAudit } from './shared/chartAudit.ts';
import { autoMatchColumns, parseCsv } from './shared/csvParser.ts';
import { runAllDeterministicTests, type SelfTestCaseResult } from './shared/selfTests.ts';
import type { AuditResult, CheckStatus, ColumnMapping, ParsedCsv } from './shared/types.ts';
import { buildStreamlitScript } from './utils/streamlitExport.ts';

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read image file.'));
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read CSV file.'));
    };
    reader.onerror = () => reject(new Error('Failed to read CSV file.'));
    reader.readAsText(file);
  });
}

function StatusLabel({ status }: { status: CheckStatus }) {
  if (status === 'misleading') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#BE123C]">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Misleading
      </span>
    );
  }
  if (status === 'unverifiable') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#B45309]">
        <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Can&apos;t verify
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#047857]">
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      Looks fair
    </span>
  );
}

export default function App() {
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageName, setImageName] = useState<string>('');
  const [csvText, setCsvText] = useState<string>('');
  const [csvName, setCsvName] = useState<string>('');
  const [claim, setClaim] = useState<string>('');
  const [activeSampleId, setActiveSampleId] = useState<string | null>(null);
  const [mascotFailed, setMascotFailed] = useState<boolean>(false);

  const [manualMapping, setManualMapping] = useState<Partial<ColumnMapping>>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditResult | null>(null);

  const [testResults, setTestResults] = useState<SelfTestCaseResult[] | null>(null);

  const parsedCsv: ParsedCsv | null = useMemo(() => {
    if (!csvText.trim()) return null;
    return parseCsv(csvText);
  }, [csvText]);

  const effectiveMapping: ColumnMapping = useMemo(() => {
    const auto = parsedCsv
      ? autoMatchColumns(parsedCsv, audit?.extractedChart ?? null)
      : {
          xColumn: null,
          yColumn: null,
          secondaryYColumn: null,
          dateColumn: null,
          percentageColumn: null,
        };
    return {
      xColumn: manualMapping.xColumn !== undefined ? manualMapping.xColumn : auto.xColumn,
      yColumn: manualMapping.yColumn !== undefined ? manualMapping.yColumn : auto.yColumn,
      secondaryYColumn:
        manualMapping.secondaryYColumn !== undefined
          ? manualMapping.secondaryYColumn
          : auto.secondaryYColumn,
      dateColumn: manualMapping.dateColumn !== undefined ? manualMapping.dateColumn : auto.dateColumn,
      percentageColumn:
        manualMapping.percentageColumn !== undefined
          ? manualMapping.percentageColumn
          : auto.percentageColumn,
    };
  }, [parsedCsv, audit?.extractedChart, manualMapping]);

  async function runAnalysis(
    targetImage: string | null,
    targetCsv: string,
    targetClaim: string,
    mappingOverride?: Partial<ColumnMapping>
  ) {
    setLoading(true);
    setErrorMsg(null);
    try {
      const response = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageDataUrl: targetImage,
          csvText: targetCsv,
          claim: targetClaim,
          mappingOverride,
        }),
      });
      const rawText = await response.text();
      let payload: (AuditResult & { error?: string }) | null = null;
      try {
        payload = JSON.parse(rawText) as AuditResult & { error?: string };
      } catch {
        payload = null;
      }

      if (!response.ok || !payload) {
        const msg =
          payload?.error ||
          (response.status === 504 || response.status === 502
            ? 'The AI chart reader took too long while busy. Please try again in a few seconds.'
            : `Server error (${response.status}). Please try again.`);
        throw new Error(msg);
      }
      setAudit(payload);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Something went wrong checking the chart.');
    } finally {
      setLoading(false);
    }
  }

  async function handleImageUpload(file: File | undefined) {
    if (!file) return;
    setErrorMsg(null);
    setActiveSampleId(null);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setImageDataUrl(dataUrl);
      setImageName(file.name);
      setAudit(null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load image.');
    }
  }

  async function handleCsvUpload(file: File | undefined) {
    if (!file) return;
    setErrorMsg(null);
    setActiveSampleId(null);
    try {
      const text = await readFileAsText(file);
      const nextCsv = parseCsv(text);
      setCsvText(text);
      setCsvName(file.name);
      setManualMapping({});

      if (nextCsv.rowCount === 0) {
        setErrorMsg(`"${file.name}" did not contain any data rows to parse.`);
        return;
      }

      if (audit && imageDataUrl) {
        const nextMap = autoMatchColumns(nextCsv, audit.extractedChart);
        setAudit(runDeterministicAudit(audit.extractedChart, nextCsv, nextMap, claim));
      } else if (!imageDataUrl) {
        const noImageChart = {
          readable: false,
          unreadableReason: 'No chart image uploaded.',
          chartType: 'unknown' as const,
          title: file.name.replace(/\.csv$/i, ''),
          xLabels: [],
          xIsDateOrTime: nextCsv.dateColumns.length > 0,
          xDateStart: null,
          xDateEnd: null,
          xOrderInverted: false,
          xGapType: 'uniform' as const,
          yAxis: {
            readable: false,
            min: null,
            max: null,
            ticks: [],
            unit: '',
            isInverted: false,
            tickGapType: 'unreadable' as const,
          },
          secondaryYAxis: {
            present: false,
            readable: false,
            min: null,
            max: null,
            ticks: [],
            unit: '',
            isInverted: false,
            tickGapType: 'unreadable' as const,
          },
          series: [],
          has3DEffect: false,
          usesScaledIcons: false,
          pieSumClaimed: null,
          extractedClaimInImage: '',
          sampleSizeMentioned: null,
        };
        const nextMap = autoMatchColumns(nextCsv, noImageChart);
        setAudit(runDeterministicAudit(noImageChart, nextCsv, nextMap, claim));
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load CSV.');
    }
  }

  function handleColumnOverride(field: keyof ColumnMapping, value: string) {
    const nextVal = value === '' ? null : value;
    const nextOverride = { ...manualMapping, [field]: nextVal };
    setManualMapping(nextOverride);

    if (audit && parsedCsv) {
      const merged: ColumnMapping = {
        ...effectiveMapping,
        [field]: nextVal,
      };
      setAudit(runDeterministicAudit(audit.extractedChart, parsedCsv, merged, claim));
    }
  }

  async function handleSelectSample(sample: SampleChartCase) {
    setActiveSampleId(sample.id);
    setErrorMsg(null);
    setManualMapping({});
    const pngDataUrl = sample.renderPng();
    const csv = sample.csvText ?? '';
    setImageDataUrl(pngDataUrl);
    setImageName(`${sample.id}.png`);
    setCsvText(csv);
    setCsvName(csv ? `${sample.id}.csv` : '');
    setClaim(sample.claim);
    await runAnalysis(pngDataUrl, csv, sample.claim);
  }

  function handleReset() {
    setImageDataUrl(null);
    setImageName('');
    setCsvText('');
    setCsvName('');
    setClaim('');
    setActiveSampleId(null);
    setManualMapping({});
    setAudit(null);
    setErrorMsg(null);
    if (imageInputRef.current) imageInputRef.current.value = '';
    if (csvInputRef.current) csvInputRef.current.value = '';
  }

  function handleDownloadStreamlit() {
    const script = buildStreamlitScript();
    const blob = new Blob([script], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'streamlit_chart_checker.py';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function handleRunSelfTests() {
    setTestResults(runAllDeterministicTests());
  }

  return (
    <div className="min-h-screen bg-[#F3F0FF] text-[#1E1B4B]">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="border-b-2 border-[#1E1B4B] bg-[#FFFDF9]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <a
            href="#upload"
            className="text-lg font-extrabold tracking-tight text-[#1E1B4B] whitespace-nowrap shrink-0"
          >
            Chart Truth Checker
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-[#312E81]">
            <a
              href="#upload"
              className="hover:text-[#4338CA] hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Upload
            </a>
            <a
              href="#results"
              className="hover:text-[#4338CA] hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Results
            </a>
            <a
              href="#fixed-chart"
              className="hover:text-[#4338CA] hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Fixed Chart
            </a>
            <a
              href="#test-suite"
              className="hover:text-[#4338CA] hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Test Suite
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleDownloadStreamlit}
              className="inline-flex items-center gap-2 rounded-lg border-2 border-[#1E1B4B] bg-[#FEF3EC] px-4 py-2 text-xs font-bold text-[#1E1B4B] shadow-[2px_2px_0px_#1E1B4B] hover:bg-[#FDE68A]/60 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4338CA]"
            >
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Download Streamlit App
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8 space-y-10">
        {/* Comic Panel Intro + Upload */}
        <section id="upload" className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-between rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] p-6 shadow-[4px_4px_0px_#1E1B4B]">
              <div>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#1E1B4B] [text-wrap:balance]">
                  Spot the trick behind any chart
                </h1>
                <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-slate-700">
                  Upload a chart image, attach the source CSV if you have it, and enter the claim made about it. All math runs in plain code, and unclear charts return &ldquo;I can&apos;t verify this&rdquo; instead of guessing.
                </p>
              </div>

              {(imageDataUrl || csvText || claim) && (
                <div className="mt-4 pt-3 border-t border-[#DDD6FE]">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#4338CA] hover:underline whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Clear inputs
                  </button>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 flex items-center justify-center overflow-hidden rounded-xl border-2 border-[#1E1B4B] bg-[#DDD6FE] shadow-[4px_4px_0px_#1E1B4B]">
              {!mascotFailed ? (
                <img
                  src="/assets/aistudio/image_7749be98.png"
                  alt="Anime character looking at a laptop asking if graphs are always telling the truth"
                  referrerPolicy="no-referrer"
                  onError={() => setMascotFailed(true)}
                  className="h-full max-h-[220px] w-full object-contain"
                />
              ) : (
                <div className="p-6 text-center text-sm font-semibold text-[#1E1B4B]">
                  Graphs are everywhere... are they telling the truth?
                </div>
              )}
            </div>
          </div>

          {/* Sample test charts bar */}
          <div className="space-y-2.5">
            <p className="text-xs font-bold text-[#312E81]">
              Try a sample chart (misleading and honest test cases):
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {SAMPLE_CHARTS.map((sample) => {
                const isSelected = activeSampleId === sample.id;
                return (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleSelectSample(sample)}
                    disabled={loading}
                    className={`flex flex-col items-start rounded-xl border-2 border-[#1E1B4B] p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[#4338CA] ${
                      isSelected
                        ? 'bg-[#FEF3EC] shadow-[3px_3px_0px_#1E1B4B]'
                        : 'bg-[#FFFDF9] hover:bg-[#EDE9FE]/70 shadow-[2px_2px_0px_#1E1B4B]'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#1E1B4B]">{sample.label}</span>
                      <span
                        className={`text-xs font-bold ${
                          sample.expectedKind === 'misleading' ? 'text-[#BE123C]' : 'text-[#047857]'
                        }`}
                      >
                        {sample.expectedKind === 'misleading' ? 'Misleading sample' : 'Honest sample'}
                      </span>
                    </div>
                    <span className="mt-1 text-xs text-slate-700">{sample.shortNote}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Upload Inputs Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Image upload */}
            <div className="rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] p-4 shadow-[4px_4px_0px_#1E1B4B] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="chart-image-input" className="text-sm font-bold text-[#1E1B4B]">
                  1. Chart image
                </label>
                <span className="text-xs text-slate-600">PNG, JPG, or WebP</span>
              </div>

              <input
                ref={imageInputRef}
                id="chart-image-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  handleImageUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
                className="block w-full text-sm text-slate-700 file:mr-4 file:rounded-lg file:border-2 file:border-[#1E1B4B] file:bg-[#FEF3EC] file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-[#1E1B4B] hover:file:bg-[#EDE9FE]"
              />

              {imageDataUrl ? (
                <div className="bg-[#F5F3FF] p-2 rounded-lg">
                  <img
                    src={imageDataUrl}
                    alt={imageName || 'Uploaded chart preview'}
                    className="max-h-56 w-full object-contain"
                  />
                  <p className="mt-1.5 text-xs text-slate-600 font-mono truncate">{imageName}</p>
                </div>
              ) : (
                <div className="flex h-32 items-center justify-center rounded-lg border-2 border-dashed border-[#C4B5FD] bg-[#F5F3FF] text-xs text-slate-600">
                  <span className="inline-flex items-center gap-2">
                    <ImageIcon className="h-4 w-4 text-[#4338CA]" aria-hidden="true" />
                    No chart image selected yet
                  </span>
                </div>
              )}
            </div>

            {/* CSV upload */}
            <div className="rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] p-4 shadow-[4px_4px_0px_#1E1B4B] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="csv-file-input" className="text-sm font-bold text-[#1E1B4B]">
                  2. Source CSV (optional)
                </label>
                <span className="text-xs text-slate-600">Needed for date-range &amp; raw-number checks</span>
              </div>

              <input
                ref={csvInputRef}
                id="csv-file-input"
                type="file"
                accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
                onChange={(e) => {
                  handleCsvUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
                className="block w-full text-sm text-slate-700 file:mr-4 file:rounded-lg file:border-2 file:border-[#1E1B4B] file:bg-[#FEF3EC] file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-[#1E1B4B] hover:file:bg-[#EDE9FE]"
              />

              {parsedCsv && parsedCsv.rowCount > 0 ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700 font-mono tabular-nums">
                    <span>{csvName || 'source.csv'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{parsedCsv.rowCount} rows</span>
                    <span aria-hidden="true">·</span>
                    <span>{parsedCsv.headers.length} columns</span>
                  </div>

                  {/* Column mapping controls */}
                  <div className="grid grid-cols-2 gap-3 rounded-lg bg-[#F5F3FF] p-3">
                    <div>
                      <label htmlFor="map-x" className="block text-xs font-semibold text-[#1E1B4B]">
                        X / Category column
                      </label>
                      <select
                        id="map-x"
                        value={effectiveMapping.xColumn ?? ''}
                        onChange={(e) => handleColumnOverride('xColumn', e.target.value)}
                        className="mt-1 w-full rounded border border-[#1E1B4B] bg-white px-2 py-1.5 text-xs text-[#1E1B4B]"
                      >
                        <option value="">None</option>
                        {parsedCsv.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="map-y" className="block text-xs font-semibold text-[#1E1B4B]">
                        Y / Value column
                      </label>
                      <select
                        id="map-y"
                        value={effectiveMapping.yColumn ?? ''}
                        onChange={(e) => handleColumnOverride('yColumn', e.target.value)}
                        className="mt-1 w-full rounded border border-[#1E1B4B] bg-white px-2 py-1.5 text-xs text-[#1E1B4B]"
                      >
                        <option value="">None</option>
                        {parsedCsv.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="map-date" className="block text-xs font-semibold text-[#1E1B4B]">
                        Date column
                      </label>
                      <select
                        id="map-date"
                        value={effectiveMapping.dateColumn ?? ''}
                        onChange={(e) => handleColumnOverride('dateColumn', e.target.value)}
                        className="mt-1 w-full rounded border border-[#1E1B4B] bg-white px-2 py-1.5 text-xs text-[#1E1B4B]"
                      >
                        <option value="">None</option>
                        {parsedCsv.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="map-sec" className="block text-xs font-semibold text-[#1E1B4B]">
                        Second Y column
                      </label>
                      <select
                        id="map-sec"
                        value={effectiveMapping.secondaryYColumn ?? ''}
                        onChange={(e) => handleColumnOverride('secondaryYColumn', e.target.value)}
                        className="mt-1 w-full rounded border border-[#1E1B4B] bg-white px-2 py-1.5 text-xs text-[#1E1B4B]"
                      >
                        <option value="">None</option>
                        {parsedCsv.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Compact CSV preview table */}
                  <div className="overflow-x-auto rounded-lg border border-[#DDD6FE] bg-white">
                    <table className="w-full text-left text-xs font-mono tabular-nums">
                      <thead className="border-b border-[#DDD6FE] bg-[#EDE9FE]/60 text-[#1E1B4B]">
                        <tr>
                          {parsedCsv.headers.slice(0, 6).map((h) => (
                            <th key={h} className="px-2.5 py-1.5 font-semibold whitespace-nowrap">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F3F0FF] text-slate-700">
                        {parsedCsv.rows.slice(0, 4).map((row, idx) => (
                          <tr key={idx}>
                            {parsedCsv.headers.slice(0, 6).map((h) => (
                              <td key={h} className="px-2.5 py-1.5 whitespace-nowrap">
                                {row[h]}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="flex h-32 items-center justify-center rounded-lg border-2 border-dashed border-[#C4B5FD] bg-[#F5F3FF] text-xs text-slate-600">
                  <span className="inline-flex items-center gap-2">
                    <FileSpreadsheet className="h-4 w-4 text-[#4338CA]" aria-hidden="true" />
                    No CSV uploaded (axis and visual checks still run)
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Claim input & Submit */}
          <div className="space-y-2">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label htmlFor="claim-input" className="block text-sm font-bold text-[#1E1B4B]">
                  3. Headline or claim made about this chart (optional — type text, no file needed)
                </label>
                <input
                  id="claim-input"
                  type="text"
                  value={claim}
                  onChange={(e) => setClaim(e.target.value)}
                  placeholder='Example: "Sales doubled this year" or "Coffee caused productivity to jump" (or leave blank)'
                  className="mt-1.5 w-full rounded-lg border-2 border-[#1E1B4B] bg-[#FFFDF9] px-3 py-2.5 text-sm text-[#1E1B4B] placeholder:text-slate-400 focus:border-[#4338CA] focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={(!imageDataUrl && !(parsedCsv && parsedCsv.rowCount > 0)) || loading}
                onClick={() => runAnalysis(imageDataUrl, csvText, claim, manualMapping)}
                className="inline-flex h-[44px] items-center justify-center gap-2 rounded-lg border-2 border-[#1E1B4B] bg-[#4338CA] px-6 py-2 text-sm font-bold text-white shadow-[3px_3px_0px_#1E1B4B] hover:bg-[#3730A3] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none transition-colors whitespace-nowrap shrink-0"
              >
                {loading ? 'Checking...' : imageDataUrl ? 'Check Chart' : 'Check CSV Data'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
              <span>Quick claim examples:</span>
              {[
                'Sales doubled this year',
                'Signups are surging 45%',
                'Ice cream caused sunglasses sales to change',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setClaim(preset)}
                  className="rounded border border-[#1E1B4B] bg-[#FFFDF9] px-2 py-0.5 text-xs font-medium text-[#312E81] hover:bg-[#EDE9FE] whitespace-nowrap"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border-2 border-[#1E1B4B] bg-[#FFF1F2] p-4 text-sm font-medium text-[#BE123C] shadow-[3px_3px_0px_#1E1B4B]"
            >
              {errorMsg}
            </div>
          )}
        </section>

        {/* Section 2: Results */}
        <section id="results" className="border-t-2 border-[#DDD6FE] pt-8 space-y-6">
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <h2 className="text-xl font-extrabold tracking-tight text-[#1E1B4B]">Audit Results</h2>
            {audit && (
              <div className="flex items-center gap-2 text-xs text-slate-700 font-mono tabular-nums">
                <span>Type: {audit.extractedChart.chartType}</span>
                <span aria-hidden="true">·</span>
                <span>{audit.usedCsv ? 'Verified with CSV' : 'Image only (no CSV)'}</span>
                <span aria-hidden="true">·</span>
                <span>{audit.findings.length} check(s)</span>
              </div>
            )}
          </div>

          {loading ? (
            <div className="rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] p-6 text-sm text-slate-700 shadow-[4px_4px_0px_#1E1B4B]">
              Reading chart values and running math checks...
            </div>
          ) : !audit ? (
            <div className="rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] p-6 text-sm text-slate-700 shadow-[4px_4px_0px_#1E1B4B]">
              Upload a chart image or CSV (or pick one of the sample charts above) to see what the chart suggests versus what the numbers actually show.
            </div>
          ) : (
            <div className="space-y-6">
              {/* Verdict Summary */}
              <div
                className={`rounded-xl border-2 border-[#1E1B4B] p-4 shadow-[4px_4px_0px_#1E1B4B] ${
                  audit.overallVerdict === 'misleading'
                    ? 'bg-[#FFF1F2]'
                    : audit.overallVerdict === 'unverifiable'
                      ? 'bg-[#FFFBEB]'
                      : 'bg-[#ECFDF5]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <StatusLabel
                    status={
                      audit.overallVerdict === 'misleading'
                        ? 'misleading'
                        : audit.overallVerdict === 'unverifiable'
                          ? 'unverifiable'
                          : 'ok'
                    }
                  />
                </div>
                <p className="mt-1.5 text-base font-bold text-[#1E1B4B]">
                  {audit.headlineSummary}
                </p>
              </div>

              {/* Findings List */}
              {audit.findings.length === 0 ? (
                <div className="rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] p-5 text-sm text-slate-700 shadow-[4px_4px_0px_#1E1B4B]">
                  Everything checked out—no axis tricks, missing proportions, or math mismatches showed up.
                </div>
              ) : (
                <div className="divide-y-2 divide-[#DDD6FE] rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] shadow-[4px_4px_0px_#1E1B4B]">
                  {audit.findings.map((finding) => (
                    <article key={finding.id} className="p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-base font-bold text-[#1E1B4B]">{finding.title}</h3>
                        <StatusLabel status={finding.status} />
                      </div>

                      <p className="text-sm text-slate-800 leading-relaxed">
                        {finding.friendExplanation}
                      </p>

                      <dl className="grid grid-cols-1 gap-3 pt-2 text-xs md:grid-cols-3">
                        <div className="rounded-lg bg-[#F5F3FF] p-3">
                          <dt className="font-bold text-[#312E81]">What the chart suggests</dt>
                          <dd className="mt-1 text-slate-700 tabular-nums">{finding.chartSuggests}</dd>
                        </div>
                        <div className="rounded-lg bg-[#F5F3FF] p-3">
                          <dt className="font-bold text-[#312E81]">What the data actually says</dt>
                          <dd className="mt-1 text-slate-700 tabular-nums">{finding.dataSays}</dd>
                        </div>
                        <div className="rounded-lg bg-[#FEF3EC] p-3">
                          <dt className="font-bold text-[#1E1B4B]">How big the gap is</dt>
                          <dd className="mt-1 font-semibold text-[#1E1B4B] tabular-nums">{finding.gapSummary}</dd>
                        </div>
                      </dl>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Section 3: Fixed Chart Side-by-Side */}
        <section id="fixed-chart" className="border-t-2 border-[#DDD6FE] pt-8 space-y-4">
          <h2 className="text-xl font-extrabold tracking-tight text-[#1E1B4B]">
            Original vs. Honest Chart
          </h2>

          {!audit ? (
            <div className="rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] p-6 text-sm text-slate-700 shadow-[4px_4px_0px_#1E1B4B]">
              After checking a chart or CSV, the original upload and an honestly scaled redraw appear side by side here.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 items-stretch">
              <div className="flex flex-col rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] p-4 shadow-[4px_4px_0px_#1E1B4B]">
                <p className="text-sm font-bold text-[#1E1B4B]">Original Uploaded Chart</p>
                {imageDataUrl ? (
                  <div className="mt-3 flex flex-1 items-center justify-center rounded-lg bg-[#F5F3FF] p-3">
                    <img
                      src={imageDataUrl}
                      alt="Original chart"
                      className="max-h-[340px] w-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="mt-3 flex flex-1 items-center justify-center rounded-lg border-2 border-dashed border-[#C4B5FD] bg-[#F5F3FF] p-6 text-center text-sm text-slate-700">
                    No chart image uploaded — showing your CSV data on the right.
                  </div>
                )}
                {claim && (
                  <p className="mt-2 text-xs text-slate-700">
                    Claim checked: &ldquo;{claim}&rdquo;
                  </p>
                )}
              </div>

              <HonestChartView spec={audit.honestChart} />
            </div>
          )}
        </section>

        {/* Section 4: Deterministic Test Suite */}
        <section id="test-suite" className="border-t-2 border-[#DDD6FE] pt-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-extrabold tracking-tight text-[#1E1B4B]">
                Plain-Code Math Self-Tests
              </h2>
              <p className="mt-1 text-sm text-slate-700">
                Verify every deterministic rule directly across misleading and honest test cases without calling AI.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunSelfTests}
              className="inline-flex items-center gap-2 rounded-lg border-2 border-[#1E1B4B] bg-[#FFFDF9] px-4 py-2 text-xs font-bold text-[#1E1B4B] shadow-[2px_2px_0px_#1E1B4B] hover:bg-[#FEF3EC] whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Run Math Self-Tests
            </button>
          </div>

          {testResults && (
            <div className="overflow-hidden rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] shadow-[4px_4px_0px_#1E1B4B]">
              <div className="border-b-2 border-[#1E1B4B] bg-[#EDE9FE] px-4 py-2.5 text-xs font-mono font-semibold tabular-nums text-[#1E1B4B]">
                {testResults.filter((r) => r.passed).length} / {testResults.length} tests passed
              </div>
              <div className="divide-y divide-[#DDD6FE]">
                {testResults.map((res) => (
                  <div
                    key={res.name}
                    className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-center gap-2">
                      {res.passed ? (
                        <CheckCircle2 className="h-4 w-4 text-[#047857] shrink-0" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-[#BE123C] shrink-0" aria-hidden="true" />
                      )}
                      <span className="text-sm font-semibold text-[#1E1B4B]">{res.name}</span>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-700">{res.detail}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
