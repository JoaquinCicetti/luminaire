// Two small SVG charts for the energy page. One series each, so there is no
// legend: the heading names what is plotted and the tooltip gives exact values.

import { useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';

const HEIGHT = 200;
const MARGIN = { top: 12, right: 8, bottom: 24, left: 60 };

function useWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** A round upper bound and three evenly spaced ticks below it. */
function scaleFor(max: number): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  const magnitude = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 2.5, 5, 10].map((m) => (m * magnitude) / 2).find((s) => s * 3 >= max) ?? magnitude * 5;
  return { top: step * 3, ticks: [0, step, step * 2, step * 3] };
}

interface Tip {
  x: number;
  y: number;
  content: ReactNode;
}

function Frame({
  width,
  ticks,
  top,
  formatTick,
  xLabels,
  children,
  tip,
  label,
}: {
  width: number;
  ticks: number[];
  top: number;
  formatTick: (value: number) => string;
  xLabels: { x: number; text: string; anchor?: 'start' | 'middle' | 'end' }[];
  children: ReactNode;
  tip: Tip | null;
  label: string;
}) {
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const y = (value: number): number => MARGIN.top + plotHeight * (1 - value / top);
  return (
    <>
      <svg width={width} height={HEIGHT} role="img" aria-label={label}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="chart__grid" x1={MARGIN.left} x2={width - MARGIN.right} y1={y(tick)} y2={y(tick)} />
            <text className="chart__tick" x={MARGIN.left - 8} y={y(tick)} textAnchor="end" dominantBaseline="middle">
              {formatTick(tick)}
            </text>
          </g>
        ))}
        {xLabels.map((l) => (
          <text key={`${l.x}${l.text}`} className="chart__tick" x={l.x} y={HEIGHT - 6} textAnchor={l.anchor ?? 'middle'}>
            {l.text}
          </text>
        ))}
        {children}
      </svg>
      {tip && (
        <div className="chart__tip" style={{ left: Math.min(Math.max(tip.x, 70), width - 70), top: tip.y }}>
          {tip.content}
        </div>
      )}
    </>
  );
}

export interface Bar {
  key: string | number;
  value: number;
  /** Axis label; leave empty to skip this bar's label. */
  label: string;
  tooltip: string;
}

export function BarChart({ bars, formatValue, label }: { bars: Bar[]; formatValue: (value: number) => string; label: string }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const { top, ticks } = scaleFor(Math.max(...bars.map((b) => b.value), 0));
  const plotWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const slot = bars.length ? plotWidth / bars.length : 0;
  const barWidth = Math.max(2, Math.min(28, slot - 2));
  const baseline = MARGIN.top + plotHeight;
  const centre = (i: number): number => MARGIN.left + slot * (i + 0.5);
  const hovered = hover == null ? null : bars[hover];

  return (
    <div className="chart" ref={ref} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <Frame
          width={width}
          top={top}
          ticks={ticks}
          formatTick={formatValue}
          label={label}
          xLabels={bars.flatMap((b, i) => (b.label ? [{ x: centre(i), text: b.label }] : []))}
          tip={
            hovered && hover != null
              ? {
                  x: centre(hover),
                  y: baseline - (hovered.value / top) * plotHeight - 8,
                  content: (
                    <>
                      <strong>{formatValue(hovered.value)}</strong>
                      {hovered.tooltip}
                    </>
                  ),
                }
              : null
          }
        >
          {bars.map((bar, i) => {
            const height = Math.max(bar.value > 0 ? 2 : 0, (bar.value / top) * plotHeight);
            const r = Math.min(4, barWidth / 2, height);
            const x = centre(i) - barWidth / 2;
            const yTop = baseline - height;
            return (
              <g key={bar.key} onPointerEnter={() => setHover(i)}>
                {/* The hit target is the whole column, not just the bar. */}
                <rect x={MARGIN.left + slot * i} y={MARGIN.top} width={slot} height={plotHeight} fill="transparent" />
                {height > 0 && (
                  <path
                    className={`chart__bar${hover === i ? ' is-hover' : ''}`}
                    d={`M${x},${baseline}V${yTop + r}a${r},${r} 0 0 1 ${r},${-r}h${barWidth - 2 * r}a${r},${r} 0 0 1 ${r},${r}V${baseline}z`}
                  />
                )}
              </g>
            );
          })}
          <line className="chart__axis" x1={MARGIN.left} x2={width - MARGIN.right} y1={baseline} y2={baseline} />
        </Frame>
      )}
    </div>
  );
}

export interface Point {
  t: number;
  value: number;
}

export function LineChart({
  points,
  formatValue,
  formatTime,
  label,
}: {
  points: Point[];
  formatValue: (value: number) => string;
  formatTime: (t: number) => string;
  label: string;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const { top, ticks } = scaleFor(Math.max(...points.map((p) => p.value), 0));
  const plotWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const baseline = MARGIN.top + plotHeight;
  const first = points[0]?.t ?? 0;
  const span = Math.max(1, (points[points.length - 1]?.t ?? 1) - first);
  const x = (t: number): number => MARGIN.left + ((t - first) / span) * plotWidth;
  const y = (value: number): number => baseline - (value / top) * plotHeight;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const hovered = hover == null ? null : points[hover];

  const onMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (points.length === 0) return;
    const px = event.clientX - event.currentTarget.getBoundingClientRect().left;
    let nearest = 0;
    points.forEach((p, i) => {
      if (Math.abs(x(p.t) - px) < Math.abs(x(points[nearest]!.t) - px)) nearest = i;
    });
    setHover(nearest);
  };

  return (
    <div className="chart" ref={ref} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <Frame
          width={width}
          top={top}
          ticks={ticks}
          formatTick={formatValue}
          label={label}
          xLabels={
            points.length > 1
              ? [
                  { x: MARGIN.left, text: formatTime(first), anchor: 'start' },
                  { x: width - MARGIN.right, text: 'now', anchor: 'end' },
                ]
              : []
          }
          tip={
            hovered
              ? {
                  x: x(hovered.t),
                  y: y(hovered.value) - 10,
                  content: (
                    <>
                      <strong>{formatValue(hovered.value)}</strong>
                      {formatTime(hovered.t)}
                    </>
                  ),
                }
              : null
          }
        >
          <line className="chart__axis" x1={MARGIN.left} x2={width - MARGIN.right} y1={baseline} y2={baseline} />
          {points.length > 1 && (
            <>
              <path className="chart__area" d={`${path}L${x(points[points.length - 1]!.t)},${baseline}L${x(first)},${baseline}z`} />
              <path className="chart__line" d={path} />
            </>
          )}
          {hovered && (
            <>
              <line className="chart__cross" x1={x(hovered.t)} x2={x(hovered.t)} y1={MARGIN.top} y2={baseline} />
              <circle className="chart__dot" cx={x(hovered.t)} cy={y(hovered.value)} r={4.5} />
            </>
          )}
        </Frame>
      )}
    </div>
  );
}
