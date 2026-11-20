import { useId, useState } from 'react';
import type { Metal } from '../types';
import { PageHeading, type ScreenProps } from './Screens';
import { DateRangeFilter } from './DateRangeFilter';
import { Empty, Field } from './ui';
import { displayDate, money, parseUnits } from '../lib/calculations';
import { datePreset, dateRangeError } from '../lib/reports';
import { rateHistory, rateSourceLabels, type RateSource } from '../lib/rate_history';

const sources: RateSource[] = ['purchase', 'sale', 'reference'];
const colors: Record<RateSource, string> = {
  purchase: '#416fa6',
  sale: '#3f8263',
  reference: '#9b8351',
};
type Point = ReturnType<typeof rateHistory>['points'][number];

function RateChart({
  points,
  metal,
  currency,
}: {
  points: Point[];
  metal: Metal;
  currency: string;
}) {
  const titleId = useId();
  const [active, setActive] = useState<Point | null>(null);
  if (!points.length)
    return (
      <Empty title="No rates to chart in this selection">
        Enter a rate on a sale or purchase, or change the date filter.
      </Empty>
    );
  const times = points.map((point) => Date.parse(`${point.date}T00:00:00Z`));
  const values = points.map((point) => Number(parseUnits(point.amount, 2)) / 100);
  const first = times.reduce((a, b) => Math.min(a, b)),
    last = times.reduce((a, b) => Math.max(a, b));
  const low = values.reduce((a, b) => Math.min(a, b)),
    high = values.reduce((a, b) => Math.max(a, b));
  const padding = Math.max((high - low) * 0.12, high * 0.01, 0.01);
  const min = Math.max(0, low - padding),
    max = high + padding;
  const x = (date: string) =>
    first === last ? 500 : 115 + ((Date.parse(`${date}T00:00:00Z`) - first) / (last - first)) * 735;
  const y = (amount: string) =>
    240 - ((Number(parseUnits(amount, 2)) / 100 - min) / (max - min)) * 210;
  const dates = [...new Set(points.map((point) => point.date))];
  const ticks =
    dates.length <= 5
      ? dates
      : [...new Set([0, 1, 2, 3, 4].map((i) => dates[Math.round((i * (dates.length - 1)) / 4)]))];
  return (
    <>
      <div className="rate-chart-legend">
        {sources
          .filter((source) => points.some((point) => point.source === source))
          .map((source) => (
            <span key={source}>
              <i style={{ background: colors[source] }} />
              {rateSourceLabels[source]}
            </span>
          ))}
      </div>
      <div className="rate-chart-scroll">
        <svg
          className="rate-history-chart"
          viewBox="0 0 900 300"
          role="img"
          aria-labelledby={titleId}
        >
          <title id={titleId}>
            {metal === 'gold' ? 'Gold' : 'Silver'} rate per fine gram versus date
          </title>
          <desc>
            Each point is the average entered rate for a date and source. Every original rate is
            listed in the records below.
          </desc>
          {[0, 1, 2, 3, 4].map((i) => {
            const value = min + ((max - min) * i) / 4,
              height = 240 - i * 52.5;
            return (
              <g key={i}>
                <line x1="115" x2="850" y1={height} y2={height} stroke="#e5ebe4" />
                <text x="102" y={height + 4} textAnchor="end">
                  {money(value.toFixed(2), currency)}
                </text>
              </g>
            );
          })}
          {ticks.map((date) => (
            <text key={date} x={x(date)} y="266" textAnchor="middle">
              {displayDate(date)}
            </text>
          ))}
          <text x="480" y="293" textAnchor="middle">
            Bill / reference date
          </text>
          {sources.map((source) => {
            const series = points.filter((point) => point.source === source);
            return (
              <g key={source}>
                <polyline
                  fill="none"
                  stroke={colors[source]}
                  strokeWidth="2.5"
                  strokeDasharray={source === 'reference' ? '6 4' : undefined}
                  points={series.map((point) => `${x(point.date)},${y(point.amount)}`).join(' ')}
                />
                {series.map((point) => (
                  <circle
                    key={point.date}
                    cx={x(point.date)}
                    cy={y(point.amount)}
                    r="5"
                    fill={colors[source]}
                    stroke="white"
                    strokeWidth="1.5"
                    tabIndex={0}
                    aria-label={`${displayDate(point.date)}, ${rateSourceLabels[source]}, ${money(point.amount, currency)} per fine gram, ${point.count} recorded rates`}
                    onMouseEnter={() => setActive(point)}
                    onMouseLeave={() => setActive(null)}
                    onFocus={() => setActive(point)}
                    onBlur={() => setActive(null)}
                  >
                    <title>
                      {displayDate(point.date)} · {rateSourceLabels[source]} ·{' '}
                      {money(point.amount, currency)}/g · {point.count} entries
                    </title>
                  </circle>
                ))}
              </g>
            );
          })}
        </svg>
      </div>
      <p className="rate-chart-hint" role="status">
        {active
          ? `${displayDate(active.date)} · ${rateSourceLabels[active.source]} · ${money(active.amount, currency)}/g · ${active.count} recorded rates`
          : 'Hover over a point or use Tab to inspect its rate. Dates without records have no new points.'}
      </p>
    </>
  );
}

export function RateHistory({ data, open }: ScreenProps) {
  const [metal, setMetal] = useState<Metal>('gold');
  const [range, setRange] = useState(() => datePreset('month'));
  const [source, setSource] = useState<RateSource | ''>('');
  const [includeCancelled, setIncludeCancelled] = useState(false);
  const error = dateRangeError(range);
  const history = error ? null : rateHistory(data, metal, range, source, includeCancelled);
  return (
    <>
      <PageHeading
        title="Metal rate history"
        description="Enter rates directly on bills. Review the saved rates and how they change over time."
      />
      <DateRangeFilter id="rate-history" value={range} onChange={setRange} />
      <div className="rate-history-filters">
        <Field label="History metal">
          <select value={metal} onChange={(e) => setMetal(e.target.value as Metal)}>
            <option value="gold">Gold</option>
            <option value="silver">Silver</option>
          </select>
        </Field>
        <Field label="Rate source">
          <select value={source} onChange={(e) => setSource(e.target.value as RateSource | '')}>
            <option value="">All sources</option>
            {sources.map((value) => (
              <option key={value} value={value}>
                {rateSourceLabels[value]}
              </option>
            ))}
          </select>
        </Field>
        <label className="rate-cancelled-filter">
          <input
            type="checkbox"
            checked={includeCancelled}
            onChange={(e) => setIncludeCancelled(e.target.checked)}
          />
          Include cancelled bills in records
        </label>
      </div>
      {history && (
        <>
          <section className="panel rate-chart-panel">
            <header className="panel-heading">
              <div>
                <h2>{metal === 'gold' ? 'Gold' : 'Silver'} rate vs date</h2>
                <p>
                  ₹ per fine gram · daily average by source. Each original entered rate stays in the
                  records below. Cancelled bills are excluded from the chart.
                </p>
              </div>
            </header>
            <RateChart
              key={`${metal}:${source}:${range.from}:${range.to}`}
              points={history.points}
              metal={metal}
              currency={data.shop.currency}
            />
          </section>
          <section className="panel rate-records-panel">
            <header className="panel-heading">
              <div>
                <h2>Recorded rates</h2>
                <p>
                  {history.records.length} entries · bills keep their issued rates permanently. Past
                  reference entries are retained as history only.
                </p>
              </div>
            </header>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Source</th>
                    <th>Bill / Party</th>
                    <th>Item</th>
                    <th className="numeric">Rate / fine gram</th>
                    <th>Recorded at</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {history.records.map((record) => (
                    <tr key={record.id}>
                      <td>{displayDate(record.date)}</td>
                      <td>{rateSourceLabels[record.source]}</td>
                      <td>
                        {record.billId ? (
                          <>
                            <button
                              className="table-link"
                              onClick={() => open({ billId: record.billId! })}
                            >
                              {record.billNumber}
                            </button>
                            <small className="cell-sub">{record.partyName}</small>
                          </>
                        ) : (
                          'Past reference'
                        )}
                      </td>
                      <td>{record.itemName || '—'}</td>
                      <td className="numeric">{money(record.amount, data.shop.currency)}</td>
                      <td>
                        {new Date(record.createdAt).toLocaleString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </td>
                      <td>
                        {record.cancelled
                          ? 'Cancelled'
                          : record.source === 'reference'
                            ? 'Saved'
                            : 'Posted'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!history.records.length && (
              <Empty title="No rates in this selection">
                Rates entered on posted sales and purchases appear here automatically.
              </Empty>
            )}
          </section>
        </>
      )}
    </>
  );
}
