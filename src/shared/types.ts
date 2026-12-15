export type ChartType =
  | 'bar'
  | 'grouped_bar'
  | 'line'
  | 'pie'
  | 'area'
  | 'scatter'
  | 'pictograph'
  | 'unknown';

export type CheckStatus = 'misleading' | 'ok' | 'unverifiable';

export type CheckCategory =
  | 'axis_zero'
  | 'axis_geometry'
  | 'dual_axis'
  | 'date_range'
  | 'percentage_math'
  | 'visual_distortion'
  | 'unsupported_claim'
  | 'verification_limit';

export interface AxisInfo {
  readable: boolean;
  min: number | null;
  max: number | null;
  ticks: number[];
  unit: string;
  isInverted: boolean;
  tickGapType: 'uniform' | 'uneven' | 'logarithmic' | 'unreadable';
}

export interface ExtractedSeries {
  name: string;
  values: Array<number | null>;
  displayedLabels: string[];
  axisAssignment: 'primary' | 'secondary';
}

export interface ExtractedChart {
  readable: boolean;
  unreadableReason: string;
  chartType: ChartType;
  title: string;
  xLabels: string[];
  xIsDateOrTime: boolean;
  xDateStart: string | null;
  xDateEnd: string | null;
  xOrderInverted: boolean;
  xGapType: 'uniform' | 'uneven' | 'unreadable';
  yAxis: AxisInfo;
  secondaryYAxis: AxisInfo & { present: boolean };
  series: ExtractedSeries[];
  has3DEffect: boolean;
  usesScaledIcons: boolean;
  pieSumClaimed: number | null;
  extractedClaimInImage: string;
  sampleSizeMentioned: number | null;
}

export interface ParsedCsv {
  headers: string[];
  rows: Array<Record<string, string>>;
  numericColumns: string[];
  dateColumns: string[];
  textColumns: string[];
  rowCount: number;
}

export interface ColumnMapping {
  xColumn: string | null;
  yColumn: string | null;
  secondaryYColumn: string | null;
  dateColumn: string | null;
  percentageColumn: string | null;
}

export interface CheckFinding {
  id: string;
  category: CheckCategory;
  status: CheckStatus;
  title: string;
  chartSuggests: string;
  dataSays: string;
  gapSummary: string;
  friendExplanation: string;
  metrics?: Record<string, string | number>;
}

export interface HonestChartSpec {
  canRedraw: boolean;
  reasonIfUnavailable?: string;
  chartType: 'bar' | 'line' | 'pie';
  title: string;
  xLabel: string;
  yLabel: string;
  unit: string;
  labels: string[];
  series: Array<{ name: string; values: number[]; color: string }>;
  yMin: number;
  yMax: number;
  sourceNote: string;
}

export interface AuditResult {
  overallVerdict: 'misleading' | 'honest' | 'unverifiable';
  headlineSummary: string;
  extractedChart: ExtractedChart;
  findings: CheckFinding[];
  honestChart: HonestChartSpec;
  usedCsv: boolean;
  appliedMapping: ColumnMapping;
}
