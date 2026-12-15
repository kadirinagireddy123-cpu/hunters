import type { HonestChartSpec } from '../shared/types.ts';

interface HonestChartViewProps {
  spec: HonestChartSpec;
}

function formatTick(val: number, unit: string): string {
  const num = Math.abs(val - Math.round(val)) < 0.05 ? Math.round(val) : Number(val.toFixed(1));
  const formatted = num.toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (unit === '$') return `$${formatted}`;
  if (unit === '%') return `${formatted}%`;
  return formatted;
}

const PIE_COLORS = ['#4338CA', '#0F766E', '#BE123C', '#D97706', '#6D28D9', '#475569'];

export function HonestChartView({ spec }: HonestChartViewProps) {
  if (!spec.canRedraw || spec.labels.length === 0 || spec.series.length === 0) {
    return (
      <div className="flex h-full min-h-[280px] flex-col items-center justify-center rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] p-6 text-center shadow-[4px_4px_0px_#1E1B4B]">
        <p className="text-sm font-bold text-[#1E1B4B]">I can&apos;t verify or redraw this chart</p>
        <p className="mt-2 max-w-md text-sm text-[#4338CA]/80">
          {spec.reasonIfUnavailable ||
            'Upload a clearer chart image or attach the source CSV so the numbers can be plotted honestly.'}
        </p>
      </div>
    );
  }

  const width = 560;
  const height = 320;
  const padLeft = 62;
  const padRight = 24;
  const padTop = 30;
  const padBottom = 56;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  if (spec.chartType === 'pie') {
    const values = spec.series[0].values.map((v) => Math.max(0, v));
    const total = values.reduce((a, b) => a + b, 0) || 1;
    const cx = 165;
    const cy = 155;
    const r = 100;
    let angle = -Math.PI / 2;

    return (
      <div className="flex flex-col rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] p-4 shadow-[4px_4px_0px_#1E1B4B]">
        <p className="text-sm font-bold text-[#1E1B4B]">{spec.title}</p>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="mt-2 w-full h-auto"
          role="img"
          aria-label={spec.title}
        >
          {values.map((val, idx) => {
            const frac = val / total;
            const sweep = frac * Math.PI * 2;
            const x1 = cx + r * Math.cos(angle);
            const y1 = cy + r * Math.sin(angle);
            const nextAngle = angle + sweep;
            const x2 = cx + r * Math.cos(nextAngle);
            const y2 = cy + r * Math.sin(nextAngle);
            const largeArc = sweep > Math.PI ? 1 : 0;
            const d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
            angle = nextAngle;
            const color = PIE_COLORS[idx % PIE_COLORS.length];
            const pct = ((val / total) * 100).toFixed(1);

            return (
              <g key={spec.labels[idx]}>
                <path d={d} fill={color} stroke="#1E1B4B" strokeWidth={2} />
                <rect x={305} y={58 + idx * 28} width={12} height={12} fill={color} stroke="#1E1B4B" strokeWidth={1.5} />
                <text x={325} y={69 + idx * 28} className="fill-[#1E1B4B] text-[12px] font-mono">
                  {spec.labels[idx]}: {pct}%
                </text>
              </g>
            );
          })}
        </svg>
        <p className="mt-2 text-xs text-slate-700">{spec.sourceNote}</p>
      </div>
    );
  }

  const yMin = spec.yMin;
  const yMax = spec.yMax > yMin ? spec.yMax : yMin + 10;
  const ySpan = yMax - yMin;

  const tickCount = 5;
  const ticks: number[] = [];
  for (let i = 0; i <= tickCount; i++) {
    ticks.push(yMin + (ySpan * i) / tickCount);
  }

  const toY = (v: number) => padTop + plotH - ((v - yMin) / ySpan) * plotH;
  const primaryValues = spec.series[0].values;

  return (
    <div className="flex flex-col rounded-xl border-2 border-[#1E1B4B] bg-[#FFFDF9] p-4 shadow-[4px_4px_0px_#1E1B4B]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-bold text-[#1E1B4B]">{spec.title}</p>
        {spec.series.length > 1 && (
          <div className="flex items-center gap-4 text-xs text-[#1E1B4B]">
            {spec.series.map((s, idx) => (
              <span key={s.name} className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 border border-[#1E1B4B]"
                  style={{ backgroundColor: idx === 0 ? '#4338CA' : '#0F766E' }}
                  aria-hidden="true"
                />
                {s.name}
              </span>
            ))}
          </div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="mt-2 w-full h-auto"
        role="img"
        aria-label={spec.title}
      >
        {/* Horizontal gridlines + Y ticks */}
        {ticks.map((tick, idx) => {
          const y = toY(tick);
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke={tick === 0 ? '#1E1B4B' : '#DDD6FE'}
                strokeWidth={tick === 0 ? 1.5 : 1}
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-[#1E1B4B] text-[11px] font-mono tabular-nums"
              >
                {formatTick(tick, spec.unit)}
              </text>
            </g>
          );
        })}

        {/* Axes */}
        <line x1={padLeft} y1={padTop} x2={padLeft} y2={padTop + plotH} stroke="#1E1B4B" strokeWidth={1.8} />
        <line
          x1={padLeft}
          y1={padTop + plotH}
          x2={width - padRight}
          y2={padTop + plotH}
          stroke="#1E1B4B"
          strokeWidth={1.8}
        />

        {/* Bar chart */}
        {spec.chartType === 'bar' &&
          primaryValues.map((val, idx) => {
            const slotW = plotW / Math.max(1, spec.labels.length);
            const barW = Math.min(48, slotW * 0.58);
            const x = padLeft + idx * slotW + (slotW - barW) / 2;
            const yZero = toY(Math.max(yMin, 0));
            const yVal = toY(val);
            const barTop = Math.min(yZero, yVal);
            const barH = Math.max(1, Math.abs(yZero - yVal));

            return (
              <g key={`${spec.labels[idx]}-${idx}`}>
                <rect
                  x={x}
                  y={barTop}
                  width={barW}
                  height={barH}
                  fill="#4338CA"
                  stroke="#1E1B4B"
                  strokeWidth={1.5}
                />
                {spec.labels.length <= 12 && (
                  <text
                    x={x + barW / 2}
                    y={barTop - 6}
                    textAnchor="middle"
                    className="fill-[#1E1B4B] text-[10px] font-mono tabular-nums"
                  >
                    {formatTick(val, spec.unit)}
                  </text>
                )}
              </g>
            );
          })}

        {/* Line chart (supports 1 or 2 normalized series) */}
        {spec.chartType === 'line' &&
          spec.series.map((series, sIdx) => {
            const n = spec.labels.length;
            const strokeColor = sIdx === 0 ? '#4338CA' : '#0F766E';
            const coords = series.values.map((val, idx) => {
              const x = n === 1 ? padLeft + plotW / 2 : padLeft + (idx / (n - 1)) * plotW;
              const y = toY(val);
              return { x, y, val };
            });
            const polyline = coords.map((c) => `${c.x},${c.y}`).join(' ');

            return (
              <g key={series.name}>
                <polyline fill="none" stroke={strokeColor} strokeWidth={2.75} points={polyline} />
                {coords.map((c, idx) => (
                  <g key={idx}>
                    <circle cx={c.x} cy={c.y} r={4} fill={strokeColor} stroke="#1E1B4B" strokeWidth={1.2} />
                    {n <= 10 && spec.series.length === 1 && (
                      <text
                        x={c.x}
                        y={c.y - 9}
                        textAnchor="middle"
                        className="fill-[#1E1B4B] text-[10px] font-mono tabular-nums"
                      >
                        {formatTick(c.val, spec.unit)}
                      </text>
                    )}
                  </g>
                ))}
              </g>
            );
          })}

        {/* X labels */}
        {spec.labels.map((lbl, idx) => {
          const n = spec.labels.length;
          const stride = n > 10 ? Math.ceil(n / 8) : 1;
          if (idx % stride !== 0 && idx !== n - 1) return null;
          const x =
            spec.chartType === 'bar'
              ? padLeft + (idx + 0.5) * (plotW / n)
              : n === 1
                ? padLeft + plotW / 2
                : padLeft + (idx / (n - 1)) * plotW;
          return (
            <text
              key={`${lbl}-${idx}`}
              x={x}
              y={padTop + plotH + 18}
              textAnchor="middle"
              className="fill-[#1E1B4B] text-[11px] font-mono"
            >
              {lbl.length > 10 ? `${lbl.slice(0, 9)}…` : lbl}
            </text>
          );
        })}

        {/* Axis labels */}
        <text
          x={padLeft + plotW / 2}
          y={height - 10}
          textAnchor="middle"
          className="fill-slate-600 text-[11px]"
        >
          {spec.xLabel}
        </text>
      </svg>

      <p className="mt-2 text-xs text-slate-700">{spec.sourceNote}</p>
    </div>
  );
}
