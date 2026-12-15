export interface SampleChartCase {
  id: string;
  label: string;
  expectedKind: 'misleading' | 'honest';
  shortNote: string;
  claim: string;
  csvText: string | null;
  renderPng: () => string;
}

function createCanvas(width = 760, height = 440): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  return [canvas, ctx];
}

function drawTruncatedBarChart(): string {
  const [canvas, ctx] = createCanvas();
  const w = canvas.width;
  const h = canvas.height;
  const left = 90;
  const right = w - 50;
  const top = 76;
  const bottom = h - 74;

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('Quarterly Revenue ($M)', left, 42);

  // Truncated Y-axis: 96 to 110
  const yMin = 96;
  const yMax = 110;
  const ticks = [96, 98, 100, 102, 104, 106, 108, 110];
  ctx.font = '14px monospace';
  ctx.textAlign = 'right';

  for (const t of ticks) {
    const y = bottom - ((t - yMin) / (yMax - yMin)) * (bottom - top);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();

    ctx.fillStyle = '#334155';
    ctx.fillText(`$${t}`, left - 12, y + 5);
  }

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left, bottom);
  ctx.lineTo(right, bottom);
  ctx.stroke();

  const items = [
    { label: 'Q1 2024', value: 100 },
    { label: 'Q2 2024', value: 108 },
  ];
  const slotW = (right - left) / items.length;
  const barW = 120;

  ctx.textAlign = 'center';
  items.forEach((item, idx) => {
    const x = left + idx * slotW + (slotW - barW) / 2;
    const barTop = bottom - ((item.value - yMin) / (yMax - yMin)) * (bottom - top);
    ctx.fillStyle = '#1D4ED8';
    ctx.fillRect(x, barTop, barW, bottom - barTop);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(`$${item.value}`, x + barW / 2, barTop - 10);

    ctx.font = '15px sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText(item.label, x + barW / 2, bottom + 28);
  });

  return canvas.toDataURL('image/png');
}

function drawHonestNonZeroLineChart(): string {
  const [canvas, ctx] = createCanvas();
  const w = canvas.width;
  const h = canvas.height;
  const left = 90;
  const right = w - 50;
  const top = 76;
  const bottom = h - 74;

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('Daily Room Temperature (°F)', left, 42);

  const yMin = 70;
  const yMax = 75;
  const ticks = [70, 71, 72, 73, 74, 75];
  ctx.font = '14px monospace';
  ctx.textAlign = 'right';

  for (const t of ticks) {
    const y = bottom - ((t - yMin) / (yMax - yMin)) * (bottom - top);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();

    ctx.fillStyle = '#334155';
    ctx.fillText(`${t}`, left - 12, y + 5);
  }

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left, bottom);
  ctx.lineTo(right, bottom);
  ctx.stroke();

  const points = [
    { label: 'Mon', val: 71.2 },
    { label: 'Tue', val: 72.4 },
    { label: 'Wed', val: 71.8 },
    { label: 'Thu', val: 73.1 },
    { label: 'Fri', val: 72.6 },
    { label: 'Sat', val: 72.0 },
  ];

  const coords = points.map((p, idx) => ({
    x: left + (idx / (points.length - 1)) * (right - left - 40) + 20,
    y: bottom - ((p.val - yMin) / (yMax - yMin)) * (bottom - top),
    ...p,
  }));

  ctx.strokeStyle = '#0F766E';
  ctx.lineWidth = 3;
  ctx.beginPath();
  coords.forEach((c, idx) => {
    if (idx === 0) ctx.moveTo(c.x, c.y);
    else ctx.lineTo(c.x, c.y);
  });
  ctx.stroke();

  ctx.textAlign = 'center';
  coords.forEach((c) => {
    ctx.fillStyle = '#0F766E';
    ctx.beginPath();
    ctx.arc(c.x, c.y, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#0F172A';
    ctx.font = '13px monospace';
    ctx.fillText(`${c.val}`, c.x, c.y - 12);

    ctx.fillStyle = '#334155';
    ctx.font = '14px sans-serif';
    ctx.fillText(c.label, c.x, bottom + 26);
  });

  return canvas.toDataURL('image/png');
}

function drawCherryPickedLineChart(): string {
  const [canvas, ctx] = createCanvas();
  const w = canvas.width;
  const h = canvas.height;
  const left = 90;
  const right = w - 50;
  const top = 76;
  const bottom = h - 74;

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('Monthly Active Signups (Mar–Aug 2024)', left, 42);

  const yMin = 80;
  const yMax = 160;
  const ticks = [80, 100, 120, 140, 160];
  ctx.font = '14px monospace';
  ctx.textAlign = 'right';

  for (const t of ticks) {
    const y = bottom - ((t - yMin) / (yMax - yMin)) * (bottom - top);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.fillStyle = '#334155';
    ctx.fillText(`${t}`, left - 12, y + 5);
  }

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left, bottom);
  ctx.lineTo(right, bottom);
  ctx.stroke();

  const points = [
    { label: '2024-03', val: 100 },
    { label: '2024-04', val: 108 },
    { label: '2024-05', val: 116 },
    { label: '2024-06', val: 125 },
    { label: '2024-07', val: 136 },
    { label: '2024-08', val: 145 },
  ];

  const coords = points.map((p, idx) => ({
    x: left + (idx / (points.length - 1)) * (right - left - 40) + 20,
    y: bottom - ((p.val - yMin) / (yMax - yMin)) * (bottom - top),
    ...p,
  }));

  ctx.strokeStyle = '#1D4ED8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  coords.forEach((c, idx) => {
    if (idx === 0) ctx.moveTo(c.x, c.y);
    else ctx.lineTo(c.x, c.y);
  });
  ctx.stroke();

  ctx.textAlign = 'center';
  coords.forEach((c) => {
    ctx.fillStyle = '#1D4ED8';
    ctx.beginPath();
    ctx.arc(c.x, c.y, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#0F172A';
    ctx.font = '13px monospace';
    ctx.fillText(`${c.val}`, c.x, c.y - 12);

    ctx.fillStyle = '#334155';
    ctx.font = '13px monospace';
    ctx.fillText(c.label, c.x, bottom + 26);
  });

  return canvas.toDataURL('image/png');
}

function drawBad3DPieChart(): string {
  const [canvas, ctx] = createCanvas();
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('Customer Platform Split (3D Pie)', 60, 44);

  const cx = 255;
  const cy = 225;
  const rx = 145;
  const ry = 88;
  const depth = 28;

  const slices = [
    { label: 'Cloud', pct: 48, color: '#1D4ED8', dark: '#1E3A8A' },
    { label: 'On-Prem', pct: 42, color: '#0F766E', dark: '#115E59' },
    { label: 'Hybrid', pct: 28, color: '#D97706', dark: '#92400E' },
  ];
  const drawSum = slices.reduce((a, b) => a + b.pct, 0);

  // Draw extruded 3D rim
  let angle = 0;
  for (const s of slices) {
    const sweep = (s.pct / drawSum) * Math.PI * 2;
    ctx.fillStyle = s.dark;
    ctx.beginPath();
    ctx.ellipse(cx, cy + depth, rx, ry, 0, angle, angle + sweep);
    ctx.lineTo(cx, cy + depth);
    ctx.closePath();
    ctx.fill();
    angle += sweep;
  }

  // Draw top tilted ellipse slices
  angle = 0;
  slices.forEach((s, idx) => {
    const sweep = (s.pct / drawSum) * Math.PI * 2;
    ctx.fillStyle = s.color;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.ellipse(cx, cy, rx, ry, 0, angle, angle + sweep);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Legend on right
    const ly = 150 + idx * 42;
    ctx.fillStyle = s.color;
    ctx.fillRect(460, ly, 16, 16);
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(`${s.label}: ${s.pct}%`, 488, ly + 14);

    angle += sweep;
  });

  return canvas.toDataURL('image/png');
}

function drawDualAxisChart(): string {
  const [canvas, ctx] = createCanvas();
  const w = canvas.width;
  const h = canvas.height;
  const left = 80;
  const right = w - 85;
  const top = 80;
  const bottom = h - 74;

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 19px sans-serif';
  ctx.fillText('Ice Cream Sales vs. Sunglasses Sales', left, 42);

  // Left axis 0..100
  ctx.font = '13px monospace';
  ctx.textAlign = 'right';
  for (const t of [0, 25, 50, 75, 100]) {
    const y = bottom - (t / 100) * (bottom - top);
    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.fillStyle = '#1D4ED8';
    ctx.fillText(`${t}`, left - 10, y + 4);
  }

  // Right axis 50..65
  ctx.textAlign = 'left';
  for (const t of [50, 55, 60, 65]) {
    const y = bottom - ((t - 50) / 15) * (bottom - top);
    ctx.fillStyle = '#DC2626';
    ctx.fillText(`${t}`, right + 10, y + 4);
  }

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left, bottom);
  ctx.lineTo(right, bottom);
  ctx.lineTo(right, top);
  ctx.stroke();

  const rows = [
    { m: 'Jan', a: 20, b: 62 },
    { m: 'Feb', a: 35, b: 54 },
    { m: 'Mar', a: 50, b: 60 },
    { m: 'Apr', a: 45, b: 51 },
    { m: 'May', a: 70, b: 58 },
    { m: 'Jun', a: 90, b: 53 },
  ];

  // Series A
  ctx.strokeStyle = '#1D4ED8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  rows.forEach((r, i) => {
    const x = left + (i / (rows.length - 1)) * (right - left - 30) + 15;
    const y = bottom - (r.a / 100) * (bottom - top);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Series B
  ctx.strokeStyle = '#DC2626';
  ctx.lineWidth = 3;
  ctx.beginPath();
  rows.forEach((r, i) => {
    const x = left + (i / (rows.length - 1)) * (right - left - 30) + 15;
    const y = bottom - ((r.b - 50) / 15) * (bottom - top);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.font = '13px sans-serif';
  ctx.fillStyle = '#334155';
  rows.forEach((r, i) => {
    const x = left + (i / (rows.length - 1)) * (right - left - 30) + 15;
    ctx.fillText(r.m, x, bottom + 24);
  });

  ctx.textAlign = 'left';
  ctx.fillStyle = '#1D4ED8';
  ctx.fillText('Left axis: Ice Cream', left, 64);
  ctx.fillStyle = '#DC2626';
  ctx.fillText('Right axis: Sunglasses', left + 185, 64);

  return canvas.toDataURL('image/png');
}

function drawHonestZeroBarChart(): string {
  const [canvas, ctx] = createCanvas();
  const w = canvas.width;
  const h = canvas.height;
  const left = 90;
  const right = w - 50;
  const top = 76;
  const bottom = h - 74;

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('Open Support Tickets by Quarter', left, 42);

  const yMin = 0;
  const yMax = 450;
  const ticks = [0, 100, 200, 300, 400];
  ctx.font = '14px monospace';
  ctx.textAlign = 'right';

  for (const t of ticks) {
    const y = bottom - ((t - yMin) / (yMax - yMin)) * (bottom - top);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.fillStyle = '#334155';
    ctx.fillText(`${t}`, left - 12, y + 5);
  }

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left, bottom);
  ctx.lineTo(right, bottom);
  ctx.stroke();

  const items = [
    { label: 'Q1', value: 400 },
    { label: 'Q2', value: 360 },
    { label: 'Q3', value: 330 },
    { label: 'Q4', value: 300 },
  ];
  const slotW = (right - left) / items.length;
  const barW = 76;

  ctx.textAlign = 'center';
  items.forEach((item, idx) => {
    const x = left + idx * slotW + (slotW - barW) / 2;
    const barTop = bottom - ((item.value - yMin) / (yMax - yMin)) * (bottom - top);
    ctx.fillStyle = '#1D4ED8';
    ctx.fillRect(x, barTop, barW, bottom - barTop);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(`${item.value}`, x + barW / 2, barTop - 8);

    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText(item.label, x + barW / 2, bottom + 26);
  });

  return canvas.toDataURL('image/png');
}

export const SAMPLE_CHARTS: SampleChartCase[] = [
  {
    id: 'truncated-bar',
    label: 'Truncated Bar Axis',
    expectedKind: 'misleading',
    shortNote: 'Bar chart starts at $96 instead of $0',
    claim: 'Revenue tripled in Q2!',
    csvText: 'Quarter,Revenue_M\nQ1 2024,100\nQ2 2024,108',
    renderPng: drawTruncatedBarChart,
  },
  {
    id: 'honest-line',
    label: 'Honest Non-Zero Line',
    expectedKind: 'honest',
    shortNote: 'Line chart from 70 to 75°F (should pass)',
    claim: 'Room temperature stayed steady around 72°F.',
    csvText: 'Day,Temp_F\nMon,71.2\nTue,72.4\nWed,71.8\nThu,73.1\nFri,72.6\nSat,72.0',
    renderPng: drawHonestNonZeroLineChart,
  },
  {
    id: 'cherry-picked-dates',
    label: 'Cherry-Picked Dates',
    expectedKind: 'misleading',
    shortNote: 'Shows 6 rising months out of 14 in CSV',
    claim: 'Monthly signups are surging 45%!',
    csvText: [
      'Month,Signups',
      '2023-09,180',
      '2023-10,172',
      '2023-11,158',
      '2023-12,140',
      '2024-01,122',
      '2024-02,110',
      '2024-03,100',
      '2024-04,108',
      '2024-05,116',
      '2024-06,125',
      '2024-07,136',
      '2024-08,145',
      '2024-09,138',
      '2024-10,130',
    ].join('\n'),
    renderPng: drawCherryPickedLineChart,
  },
  {
    id: 'bad-3d-pie',
    label: '3D Pie & Bad Math',
    expectedKind: 'misleading',
    shortNote: 'Slices add to 118% and disagree with CSV',
    claim: 'Cloud leads with 48% market share.',
    csvText: 'Platform,Customers\nCloud,320\nOn-Prem,340\nHybrid,340',
    renderPng: drawBad3DPieChart,
  },
  {
    id: 'dual-axis-causal',
    label: 'Dual Axis & Causation',
    expectedKind: 'misleading',
    shortNote: 'Two Y-axes + causal claim on weak data',
    claim: 'Higher ice cream sales caused sunglasses sales to change.',
    csvText: 'Month,IceCream,Sunglasses\nJan,20,62\nFeb,35,54\nMar,50,60\nApr,45,51\nMay,70,58\nJun,90,53',
    renderPng: drawDualAxisChart,
  },
  {
    id: 'honest-bar',
    label: 'Honest Zero-Based Bar',
    expectedKind: 'honest',
    shortNote: 'Zero baseline & exact CSV match',
    claim: 'Support tickets dropped 25% from Q1 to Q4.',
    csvText: 'Quarter,Tickets\nQ1,400\nQ2,360\nQ3,330\nQ4,300',
    renderPng: drawHonestZeroBarChart,
  },
];
