import type { EnergyReport, Snapshot } from '@luminaire/core';
import { useEffect, useState } from 'react';
import { client } from '../client';
import { BarChart, LineChart } from '../components/charts';
import { formatKwh, formatMoney, formatTime, formatWatts } from '../format';
import { Empty, PageHead, Segmented } from '../ui';

const REFRESH_MS = 10_000;
const formatWh = (wh: number): string => (wh >= 1000 ? `${(wh / 1000).toFixed(1)} kWh` : `${Math.round(wh)} Wh`);

export function Energy({ snapshot }: { snapshot: Snapshot }) {
  const [report, setReport] = useState<EnergyReport | null>(null);
  const [range, setRange] = useState<'day' | 'week'>('day');
  const hasPlugs = snapshot.devices.some((d) => d.type === 'plug');

  useEffect(() => {
    if (!hasPlugs) return;
    let cancelled = false;
    const load = (): void => {
      // A failed refresh keeps the last report on screen; the next tick retries.
      client.energy().then(
        (r) => !cancelled && setReport(r),
        () => undefined,
      );
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasPlugs]);

  if (!hasPlugs) {
    return (
      <>
        <PageHead title="Energy" />
        <Empty title="No plugs yet">Add a smart plug with power metering and its consumption is charted here.</Empty>
      </>
    );
  }
  if (!report) return <PageHead title="Energy" hint="Loading readings" />;

  const cost = (kwh: number): string => formatMoney(kwh * report.tariff, report.currency);
  const metered = report.devices.some((d) => d.watts != null) || report.weekKwh > 0;
  const bars =
    range === 'day'
      ? report.hourly.map((h, i) => {
          const hour = new Date(h.start).getHours();
          return {
            key: h.start,
            value: h.wh,
            label: i % 3 === 2 ? `${String(hour).padStart(2, '0')}:00` : '',
            tooltip: `${formatTime(h.start)} to ${formatTime(h.start + 3_600_000)}`,
          };
        })
      : report.daily.map((d) => {
          const date = new Date(d.start);
          return {
            key: d.start,
            value: d.wh,
            label: date.toLocaleDateString([], { weekday: 'short' }),
            tooltip: date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' }),
          };
        });

  return (
    <>
      <PageHead title="Energy" hint={`Measured by your metering plugs. Costs use ${formatMoney(report.tariff, report.currency)} per kWh.`} />
      {!metered && <div className="banner">None of your plugs has reported a power reading yet. Plugs without a meter only switch on and off.</div>}

      <div className="stats">
        <div className="stat">
          <span>Right now</span>
          <strong>{formatWatts(report.totalWatts)}</strong>
        </div>
        <div className="stat">
          <span>Today</span>
          <strong>{formatKwh(report.todayKwh)}</strong>
          <em>{cost(report.todayKwh)}</em>
        </div>
        <div className="stat">
          <span>Last 7 days</span>
          <strong>{formatKwh(report.weekKwh)}</strong>
          <em>{cost(report.weekKwh)}</em>
        </div>
      </div>

      <section className="section panel">
        <header className="panel__head">
          <h2>{range === 'day' ? 'Energy used per hour' : 'Energy used per day'}</h2>
          <Segmented
            label="Range"
            value={range}
            onChange={setRange}
            options={[
              { value: 'day', label: '24 hours' },
              { value: 'week', label: '7 days' },
            ]}
          />
        </header>
        <BarChart
          bars={bars}
          formatValue={formatWh}
          label={range === 'day' ? 'Energy per hour over the last 24 hours' : 'Energy per day over the last 7 days'}
        />
      </section>

      <section className="section panel">
        <header className="panel__head">
          <h2>Power draw, last 30 minutes</h2>
        </header>
        {report.live.length > 1 ? (
          <LineChart
            points={report.live.map((p) => ({ t: p.t, value: p.watts }))}
            formatValue={(w) => `${Math.round(w)} W`}
            formatTime={formatTime}
            label="Total power draw over the last 30 minutes"
          />
        ) : (
          <p className="panel__note">Collecting readings. The line appears after a few seconds.</p>
        )}
      </section>

      <section className="section">
        <h2>By plug</h2>
        <div className="tablewrap">
          <table className="table">
            <thead>
              <tr>
                <th>Plug</th>
                <th className="num">Now</th>
                <th className="num">Today</th>
                <th className="num">7 days</th>
                <th className="num">7-day cost</th>
              </tr>
            </thead>
            <tbody>
              {report.devices.map((d) => (
                <tr key={d.id}>
                  <td>{d.name}</td>
                  <td className="num">{d.online ? formatWatts(d.watts) : 'offline'}</td>
                  <td className="num">{formatKwh(d.todayKwh)}</td>
                  <td className="num">{formatKwh(d.weekKwh)}</td>
                  <td className="num">{cost(d.weekKwh)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
