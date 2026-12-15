import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { autoMatchColumns, parseCsv } from './src/shared/csvParser.ts';
import { runDeterministicAudit } from './src/shared/chartAudit.ts';
import type { ColumnMapping, ExtractedChart } from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_CSV_CHARS = 2 * 1024 * 1024;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 9000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const CHART_EXTRACTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    readable: {
      type: Type.BOOLEAN,
      description: 'True only if axis labels/ticks and data values can be read reliably without guessing.',
    },
    unreadableReason: {
      type: Type.STRING,
      description: 'If readable is false, explain specifically why (blurry, no numbers, cropped axis). Empty string if readable.',
    },
    chartType: {
      type: Type.STRING,
      description: 'One of: bar, grouped_bar, line, pie, area, scatter, pictograph, unknown',
    },
    title: { type: Type.STRING },
    xLabels: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Exact category or date labels along the X-axis (or pie slice names) in visual order from left to right.',
    },
    xIsDateOrTime: { type: Type.BOOLEAN },
    xDateStart: { type: Type.STRING, nullable: true },
    xDateEnd: { type: Type.STRING, nullable: true },
    xOrderInverted: {
      type: Type.BOOLEAN,
      description: 'True if dates/times run backwards from right to left (newest on the left, oldest on the right).',
    },
    xGapType: {
      type: Type.STRING,
      description: 'One of: uniform, uneven, unreadable',
    },
    yAxis: {
      type: Type.OBJECT,
      properties: {
        readable: { type: Type.BOOLEAN },
        min: { type: Type.NUMBER, nullable: true },
        max: { type: Type.NUMBER, nullable: true },
        ticks: {
          type: Type.ARRAY,
          items: { type: Type.NUMBER },
          description: 'Numeric tick labels from bottom of the Y-axis to the top.',
        },
        unit: { type: Type.STRING, description: 'Unit symbol like %, $, users, or empty string.' },
        isInverted: {
          type: Type.BOOLEAN,
          description: 'True if larger numbers are at the bottom and smaller numbers are at the top.',
        },
        tickGapType: {
          type: Type.STRING,
          description: 'One of: uniform, uneven, logarithmic, unreadable',
        },
      },
      required: ['readable', 'ticks', 'unit', 'isInverted', 'tickGapType'],
    },
    secondaryYAxis: {
      type: Type.OBJECT,
      properties: {
        present: { type: Type.BOOLEAN },
        readable: { type: Type.BOOLEAN },
        min: { type: Type.NUMBER, nullable: true },
        max: { type: Type.NUMBER, nullable: true },
        ticks: { type: Type.ARRAY, items: { type: Type.NUMBER } },
        unit: { type: Type.STRING },
        isInverted: { type: Type.BOOLEAN },
        tickGapType: { type: Type.STRING },
      },
      required: ['present', 'readable', 'ticks', 'unit', 'isInverted', 'tickGapType'],
    },
    series: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          values: {
            type: Type.ARRAY,
            items: { type: Type.NUMBER, nullable: true },
            description: 'Numeric values corresponding to xLabels in the same order. Use null if unreadable.',
          },
          displayedLabels: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Exact text labels printed on bars/slices/points if any.',
          },
          axisAssignment: {
            type: Type.STRING,
            description: 'primary or secondary',
          },
        },
        required: ['name', 'values', 'displayedLabels', 'axisAssignment'],
      },
    },
    has3DEffect: {
      type: Type.BOOLEAN,
      description: 'True if bars, pie slices, or area ribbons are rendered with 3D perspective/extrusion/tilt.',
    },
    usesScaledIcons: {
      type: Type.BOOLEAN,
      description: 'True if values are shown with icons/illustrations whose width AND height both scale with the number.',
    },
    pieSumClaimed: { type: Type.NUMBER, nullable: true },
    extractedClaimInImage: {
      type: Type.STRING,
      description: 'Any headline, subtitle, or callout claim printed inside the image.',
    },
    sampleSizeMentioned: {
      type: Type.NUMBER,
      nullable: true,
      description: 'If the image explicitly prints n=... or sample size, extract that integer; otherwise null.',
    },
  },
  required: [
    'readable',
    'unreadableReason',
    'chartType',
    'title',
    'xLabels',
    'xIsDateOrTime',
    'xOrderInverted',
    'xGapType',
    'yAxis',
    'secondaryYAxis',
    'series',
    'has3DEffect',
    'usesScaledIcons',
    'extractedClaimInImage',
  ],
};

function sanitizeExtractedChart(raw: Partial<ExtractedChart>): ExtractedChart {
  const validChartTypes = new Set([
    'bar',
    'grouped_bar',
    'line',
    'pie',
    'area',
    'scatter',
    'pictograph',
    'unknown',
  ]);
  const chartType = validChartTypes.has(raw.chartType ?? '') ? (raw.chartType as ExtractedChart['chartType']) : 'unknown';

  return {
    readable: Boolean(raw.readable),
    unreadableReason: raw.unreadableReason ?? '',
    chartType,
    title: raw.title ?? '',
    xLabels: Array.isArray(raw.xLabels) ? raw.xLabels.map(String) : [],
    xIsDateOrTime: Boolean(raw.xIsDateOrTime),
    xDateStart: raw.xDateStart ?? null,
    xDateEnd: raw.xDateEnd ?? null,
    xOrderInverted: Boolean(raw.xOrderInverted),
    xGapType:
      raw.xGapType === 'uneven' || raw.xGapType === 'unreadable' ? raw.xGapType : 'uniform',
    yAxis: {
      readable: Boolean(raw.yAxis?.readable),
      min: typeof raw.yAxis?.min === 'number' && Number.isFinite(raw.yAxis.min) ? raw.yAxis.min : null,
      max: typeof raw.yAxis?.max === 'number' && Number.isFinite(raw.yAxis.max) ? raw.yAxis.max : null,
      ticks: Array.isArray(raw.yAxis?.ticks)
        ? raw.yAxis.ticks.filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
        : [],
      unit: raw.yAxis?.unit ?? '',
      isInverted: Boolean(raw.yAxis?.isInverted),
      tickGapType:
        raw.yAxis?.tickGapType === 'uneven' ||
        raw.yAxis?.tickGapType === 'logarithmic' ||
        raw.yAxis?.tickGapType === 'unreadable'
          ? raw.yAxis.tickGapType
          : 'uniform',
    },
    secondaryYAxis: {
      present: Boolean(raw.secondaryYAxis?.present),
      readable: Boolean(raw.secondaryYAxis?.readable),
      min:
        typeof raw.secondaryYAxis?.min === 'number' && Number.isFinite(raw.secondaryYAxis.min)
          ? raw.secondaryYAxis.min
          : null,
      max:
        typeof raw.secondaryYAxis?.max === 'number' && Number.isFinite(raw.secondaryYAxis.max)
          ? raw.secondaryYAxis.max
          : null,
      ticks: Array.isArray(raw.secondaryYAxis?.ticks)
        ? raw.secondaryYAxis.ticks.filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
        : [],
      unit: raw.secondaryYAxis?.unit ?? '',
      isInverted: Boolean(raw.secondaryYAxis?.isInverted),
      tickGapType:
        raw.secondaryYAxis?.tickGapType === 'uneven' ||
        raw.secondaryYAxis?.tickGapType === 'logarithmic' ||
        raw.secondaryYAxis?.tickGapType === 'unreadable'
          ? raw.secondaryYAxis.tickGapType
          : 'uniform',
    },
    series: Array.isArray(raw.series)
      ? raw.series.map((s) => ({
          name: String(s.name ?? 'Series'),
          values: Array.isArray(s.values)
            ? s.values.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null))
            : [],
          displayedLabels: Array.isArray(s.displayedLabels) ? s.displayedLabels.map(String) : [],
          axisAssignment: s.axisAssignment === 'secondary' ? 'secondary' : 'primary',
        }))
      : [],
    has3DEffect: Boolean(raw.has3DEffect),
    usesScaledIcons: Boolean(raw.usesScaledIcons),
    pieSumClaimed:
      typeof raw.pieSumClaimed === 'number' && Number.isFinite(raw.pieSumClaimed)
        ? raw.pieSumClaimed
        : null,
    extractedClaimInImage: raw.extractedClaimInImage ?? '',
    sampleSizeMentioned:
      typeof raw.sampleSizeMentioned === 'number' && Number.isFinite(raw.sampleSizeMentioned)
        ? raw.sampleSizeMentioned
        : null,
  };
}

function isTransientModelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('429') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('high demand') ||
    msg.includes('timed out') ||
    msg.includes('AbortError') ||
    msg.includes('fetch failed')
  );
}

function formatFriendlyServerError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY')) {
    return 'GEMINI_API_KEY is missing in Settings > Secrets.';
  }
  if (
    raw.includes('503') ||
    raw.includes('504') ||
    raw.includes('UNAVAILABLE') ||
    raw.includes('DEADLINE_EXCEEDED') ||
    raw.includes('high demand')
  ) {
    return 'The AI chart reader is temporarily busy. Please wait a few seconds and click Check Chart again—or upload a CSV by itself for instant math checks.';
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return 'Rate limit reached right now. Please wait a moment and try again.';
  }
  return raw;
}

async function generateWithRetryAndFallback(
  ai: GoogleGenAI,
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
  preferredModel = 'gemini-4-hydrogen'
) {
  const attempts: Array<{ model: string; useThinking: boolean }> =
    preferredModel === 'gemini-3.5-flash-lite'
      ? [{ model: 'gemini-3.5-flash-lite', useThinking: false }]
      : [
          { model: 'gemini-4-hydrogen', useThinking: true },
          { model: 'gemini-3.5-flash-lite', useThinking: false },
        ];

  let lastErr: unknown;
  for (const attempt of attempts) {
    try {
      const config = { ...(params.config ?? {}) };
      if (!attempt.useThinking && 'thinkingConfig' in config) {
        delete (config as Record<string, unknown>).thinkingConfig;
      }
      const response = await ai.models.generateContent({
        ...params,
        model: attempt.model,
        config,
      });
      return { response, usedModel: attempt.model };
    } catch (err) {
      lastErr = err;
      if (!isTransientModelError(err)) {
        throw err;
      }
    }
  }
  throw lastErr;
}

async function extractChartFromImage(
  ai: GoogleGenAI,
  mimeType: string,
  base64Data: string
): Promise<{ chart: ExtractedChart; usedModel: string }> {
  const prompt = [
    'Read this chart image and extract only what is literally drawn or printed.',
    'Rules:',
    '1. Do NOT calculate ratios, growth rates, or totals yourself.',
    '2. List yAxis.ticks strictly in order from the bottom of the Y-axis to the top.',
    '3. Set yAxis.isInverted=true ONLY if larger numbers are near the bottom and smaller numbers are near the top.',
    '4. Set yAxis.min to the bottom-most tick value on the Y-axis (or bottom baseline value).',
    '5. If the image is blurry, cropped, or lacks readable tick marks/numbers so values cannot be determined without guessing, set readable=false and explain in unreadableReason.',
    '6. Set has3DEffect=true if bars, ribbons, or pie slices use 3D perspective/depth.',
    '7. Set usesScaledIcons=true if data values are represented by icons/pictures scaled in both width and height.',
  ].join('\n');

  const { response, usedModel } = await generateWithRetryAndFallback(ai, {
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Data,
          },
        },
        { text: prompt },
      ],
    },
    config: {
      systemInstruction:
        'You are a literal chart transcription reader. Never invent missing numbers and never perform arithmetic.',
      responseMimeType: 'application/json',
      responseSchema: CHART_EXTRACTION_SCHEMA,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Empty response from vision reader.');
  }
  const parsed = JSON.parse(rawText) as Partial<ExtractedChart>;
  return { chart: sanitizeExtractedChart(parsed), usedModel };
}

async function polishWordingWithAi(
  ai: GoogleGenAI,
  headlineSummary: string,
  findings: Array<{ id: string; status: string; title: string; chartSuggests: string; dataSays: string; gapSummary: string; friendExplanation: string }>,
  preferredModel: string
): Promise<{ headlineSummary: string; explanations: Record<string, string> } | null> {
  if (findings.length === 0) return null;

  const polishPromise = generateWithRetryAndFallback(
    ai,
    {
      contents: JSON.stringify({
        headlineSummary,
        findings: findings.map((f) => ({
          id: f.id,
          status: f.status,
          title: f.title,
          chartSuggests: f.chartSuggests,
          dataSays: f.dataSays,
          gapSummary: f.gapSummary,
          draftExplanation: f.friendExplanation,
        })),
      }),
      config: {
        systemInstruction: [
          'Rewrite each draftExplanation and headlineSummary the way you would explain it to a smart friend in 1-2 short, plain sentences.',
          'Strict rules: Keep every exact number, percentage, date, and "I can\'t verify" phrase intact. Do NOT add new calculations, emojis, or hype.',
        ].join(' '),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headlineSummary: { type: Type.STRING },
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                },
                required: ['id', 'explanation'],
              },
            },
          },
          required: ['headlineSummary', 'items'],
        },
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    },
    preferredModel
  );

  const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000));
  const raced = await Promise.race([polishPromise, timeoutPromise]);
  if (!raced) return null;

  const text = (raced.response.text ?? '').trim();
  if (!text) return null;
  const parsed = JSON.parse(text) as {
    headlineSummary?: string;
    items?: Array<{ id: string; explanation: string }>;
  };
  const explanations: Record<string, string> = {};
  for (const item of parsed.items ?? []) {
    if (item.id && item.explanation) {
      explanations[item.id] = item.explanation;
    }
  }
  return {
    headlineSummary: parsed.headlineSummary || headlineSummary,
    explanations,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err) {
      res.status(400).json({ error: 'Request payload was too large or invalid JSON.' });
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/analyze', async (req, res) => {
    try {
      const { imageDataUrl, csvText, claim, mappingOverride } = req.body as {
        imageDataUrl?: unknown;
        csvText?: unknown;
        claim?: unknown;
        mappingOverride?: Partial<ColumnMapping>;
      };

      const safeCsvText = typeof csvText === 'string' ? csvText : '';
      if (safeCsvText.length > MAX_CSV_CHARS) {
        res.status(400).json({ error: 'CSV file is too large (over 2 MB).' });
        return;
      }

      const hasImage = typeof imageDataUrl === 'string' && imageDataUrl.trim().length > 0;
      const hasCsv = safeCsvText.trim().length > 0;

      if (!hasImage && !hasCsv) {
        res.status(400).json({ error: 'Please upload a chart image or a CSV file.' });
        return;
      }

      let mimeType = '';
      let base64Data = '';
      if (hasImage) {
        const match = (imageDataUrl as string).match(
          /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/
        );
        if (!match) {
          res.status(400).json({ error: 'Unsupported image format. Please use PNG, JPEG, or WebP.' });
          return;
        }
        mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
        base64Data = match[2];
        const byteSize = Buffer.byteLength(base64Data, 'base64');
        if (byteSize > MAX_IMAGE_BYTES) {
          res.status(400).json({ error: 'Chart image is larger than 6 MB. Please upload a smaller image.' });
          return;
        }
      }

      const safeClaim = typeof claim === 'string' ? claim.slice(0, 1000) : '';
      const ai = hasImage ? getAiClient() : null;

      let usedModel = 'gemini-4-hydrogen';
      let extractedChart: ExtractedChart;
      if (hasImage && ai) {
        const extractedRes = await extractChartFromImage(ai, mimeType, base64Data);
        extractedChart = extractedRes.chart;
        usedModel = extractedRes.usedModel;
      } else {
        extractedChart = sanitizeExtractedChart({
          readable: false,
          unreadableReason: 'No chart image uploaded.',
          chartType: 'unknown',
          title: '',
        });
      }

      const parsedCsv = hasCsv ? parseCsv(safeCsvText) : null;
      const autoMapping = parsedCsv
        ? autoMatchColumns(parsedCsv, extractedChart)
        : {
            xColumn: null,
            yColumn: null,
            secondaryYColumn: null,
            dateColumn: null,
            percentageColumn: null,
          };

      const appliedMapping: ColumnMapping = {
        xColumn:
          mappingOverride?.xColumn !== undefined ? mappingOverride.xColumn : autoMapping.xColumn,
        yColumn:
          mappingOverride?.yColumn !== undefined ? mappingOverride.yColumn : autoMapping.yColumn,
        secondaryYColumn:
          mappingOverride?.secondaryYColumn !== undefined
            ? mappingOverride.secondaryYColumn
            : autoMapping.secondaryYColumn,
        dateColumn:
          mappingOverride?.dateColumn !== undefined
            ? mappingOverride.dateColumn
            : autoMapping.dateColumn,
        percentageColumn:
          mappingOverride?.percentageColumn !== undefined
            ? mappingOverride.percentageColumn
            : autoMapping.percentageColumn,
      };

      const audit = runDeterministicAudit(extractedChart, parsedCsv, appliedMapping, safeClaim);

      if (ai) {
        try {
          const polished = await polishWordingWithAi(
            ai,
            audit.headlineSummary,
            audit.findings,
            usedModel
          );
          if (polished) {
            audit.headlineSummary = polished.headlineSummary;
            audit.findings = audit.findings.map((f) => ({
              ...f,
              friendExplanation: polished.explanations[f.id] || f.friendExplanation,
            }));
          }
        } catch {
          // Keep deterministic friendExplanation if optional wording pass fails
        }
      }

      res.json(audit);
    } catch (err: unknown) {
      const rawMessage = err instanceof Error ? err.message : '';
      const status = rawMessage.includes('GEMINI_API_KEY') ? 500 : 502;
      res.status(status).json({ error: formatFriendlyServerError(err) });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
