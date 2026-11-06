import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRight,
  CalendarDays,
  Check,
  Clock3,
  Cloud,
  Database,
  Download,
  HardDrive,
  History,
  Layers3,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wallet,
} from 'lucide-react';
import type { Metal, Snapshot } from '../types';
import {
  businessDate,
  displayDate,
  formatUnits,
  grams,
  money,
  parseUnits,
} from '../lib/calculations';
import { BillTable, Empty, MetalMark } from './ui';
import { DateRangeFilter } from './DateRangeFilter';
import {
  datePreset,
  dateRangeError,
  overviewReport,
  tradingBuckets,
  type DateRange,
} from '../lib/reports';

export type Route =
  | 'overview'
  | 'transactions'
  | 'ledger'
  | 'parties'
  | 'stock'
  | 'payments'
  | 'rates'
  | 'types'
  | 'backups'
  | 'settings'
  | 'license';
export type Modal =
  | 'sale'
  | 'purchase'
  | 'rate'
  | 'party'
  | 'type'
  | 'stock'
  | 'payment'
  | 'export'
  | 'restore'
  | { billId: string }
  | { paymentBillId: string }
  | { localBackupId: string }
  | { editPartyId: string }
  | null;
export interface ScreenProps {
  data: Snapshot;
  open: (modal: Modal) => void;
  navigate: (route: Route) => void;
  viewLedger?: (partyId: string) => void;
}

export function RateCards({
  data,
  open,
  date = businessDate(),
}: Pick<ScreenProps, 'data' | 'open'> & { date?: string }) {
  return (
    <div className="rate-grid">
      {(['gold', 'silver'] as Metal[]).map((metal) => {
        const rate = data.rates.find((r) => r.metal === metal && r.date === date);
        return (
          <div className={`rate-card ${metal}`} key={metal}>
            <MetalMark metal={metal} />
            <div className="rate-card-title">
              <strong>{metal === 'gold' ? 'Gold' : 'Silver'}</strong>
              <span>100% fine · per gram</span>
            </div>
            <div className="rate-card-value">
              {rate ? (
                <>
                  <strong>{money(rate.amount, data.shop.currency)}</strong>
                  <span>
                    <Check size={12} />{' '}
                    {date === businessDate() ? "Today's rate" : displayDate(date)}
                  </span>
                </>
              ) : (
                <button className="text-button" onClick={() => open('rate')}>
                  {date === businessDate() ? "Set today's rate" : 'Rate not recorded'}{' '}
                  <ArrowRight size={14} />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Overview({ data, open, navigate }: ScreenProps) {
  const [range, setRange] = useState<DateRange>(() => datePreset('today'));
  const error = dateRangeError(range);
  const report = error ? null : overviewReport(data, range);
  const posted = report?.posted ?? [];
  const rateDate = range.to || businessDate();
  const asOf = range.to ? displayDate(range.to) : 'all posted dates';
  const stats = [
    {
      label: 'Sales in period',
      value: report?.sales ?? '0',
      icon: ArrowUpRight,
      className: 'green',
      detail: `${posted.filter((b) => b.kind === 'sale').length} posted sales in selected period`,
    },
    {
      label: 'Purchases in period',
      value: report?.purchases ?? '0',
      icon: ArrowDownLeft,
      className: 'gold',
      detail: `${posted.filter((b) => b.kind === 'purchase').length} posted purchases in selected period`,
    },
    {
      label: 'To receive',
      value: report?.receivable ?? '0',
      icon: Wallet,
      className: 'blue',
      detail: `Outstanding as of ${asOf}`,
    },
    {
      label: 'To pay',
      value: report?.payable ?? '0',
      icon: Users,
      className: 'purple',
      detail: `Outstanding as of ${asOf}`,
    },
  ];
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR BUSINESS, AT A GLANCE</div>
          <h1>
            A clear view of your day<span className="gold-text">.</span>
          </h1>
          <p>Every gram accounted for. Every transaction in one place.</p>
        </div>
        <div className="heading-actions">
          <button className="button" onClick={() => open('purchase')}>
            <ArrowDownLeft size={17} />
            New purchase
          </button>
          <button className="button primary" onClick={() => open('sale')}>
            <Plus size={18} />
            New sale
          </button>
        </div>
      </div>
      <DateRangeFilter id="overview" value={range} onChange={setRange} />
      {!error && (
        <>
          <div className="section-label">
            <div>
              <span className="live-dot" />
              <h2>{rateDate === businessDate() ? "Today's metal rates" : 'Metal rates'}</h2>
              <span className="subtle">{displayDate(rateDate)}</span>
            </div>
            <button className="text-button" onClick={() => open('rate')}>
              <SlidersHorizontal size={14} />
              Manage rates
            </button>
          </div>
          <RateCards data={data} open={open} date={rateDate} />
          <div className="stats-grid">
            {stats.map((stat) => (
              <article className="stat-card" key={stat.label}>
                <div className="stat-top">
                  <span>{stat.label}</span>
                  <div className={`stat-icon ${stat.className}`}>
                    <stat.icon size={18} />
                  </div>
                </div>
                <strong>{money(stat.value, data.shop.currency)}</strong>
                <p>{stat.detail}</p>
              </article>
            ))}
          </div>
          <div className="dashboard-grid">
            <section className="panel activity-panel">
              <header className="panel-heading">
                <div>
                  <h2>Recent transactions</h2>
                  <p>Latest sales and purchases in the selected period</p>
                </div>
                <button className="text-button" onClick={() => navigate('transactions')}>
                  View all <ArrowRight size={15} />
                </button>
              </header>
              <BillTable
                bills={(report?.bills ?? []).slice(0, 5)}
                data={data}
                onView={(id) => open({ billId: id })}
                compact
              />
              <footer className="panel-footer">
                <span>
                  <ShieldCheck size={14} />
                  Saved locally on this computer
                </span>
                <span>{report?.bills.length ?? 0} transactions in period</span>
              </footer>
            </section>
            <section className="panel stock-panel">
              <header className="panel-heading">
                <div>
                  <h2>Metal in hand</h2>
                  <p>Current stock · all posted dates</p>
                </div>
                <Layers3 size={18} className="subtle" />
              </header>
              <div className="stock-summary">
                {(['gold', 'silver'] as Metal[]).map((metal) => {
                  const rows = data.stock.filter((s) => s.metal === metal);
                  const fine = formatUnits(
                    rows.reduce((sum, s) => sum + parseUnits(s.fineWeight, 8), 0n),
                    8,
                  );
                  const gross = formatUnits(
                    rows.reduce((sum, s) => sum + parseUnits(s.weight, 3), 0n),
                    3,
                  );
                  return (
                    <div className="stock-metal" key={metal}>
                      <div>
                        <MetalMark metal={metal} />
                        <span>
                          {metal === 'gold' ? 'Gold' : 'Silver'}
                          <small>
                            {new Set(rows.map((r) => r.itemTypeId)).size} item types in stock
                          </small>
                        </span>
                      </div>
                      <strong>
                        {grams(fine)} <small>g fine</small>
                      </strong>
                      <div className="stock-track">
                        <span className={metal} />
                      </div>
                      <p>{grams(gross)} g entered weight</p>
                    </div>
                  );
                })}
              </div>
              <button className="stock-link" onClick={() => navigate('stock')}>
                Explore inventory <ArrowRight size={16} />
              </button>
            </section>
          </div>
          <div className="bottom-grid">
            <TradingOverview data={data} range={range} />
            <div className="workspace-note">
              <div className="note-icon">
                <ShieldCheck size={25} strokeWidth={1.5} />
              </div>
              <span className="eyebrow">YOUR WORKSPACE, YOUR RECORDS</span>
              <h2>Local by design.</h2>
              <p>
                Your records stay on this computer. Keep a separate backup to protect them if the
                computer is lost or damaged.
              </p>
              <button className="text-button" onClick={() => navigate('backups')}>
                Manage backups <ArrowRight size={15} />
              </button>
              <div className="note-foot">
                <span className="live-dot" />
                Offline trading available
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function TradingOverview({ data, range }: { data: Snapshot; range: DateRange }) {
  const days = tradingBuckets(data.bills, range);
  const max = Math.max(1, ...days.flatMap((day) => [Number(day.sale), Number(day.purchase)]));
  return (
    <section className="panel trading-panel">
      <header className="panel-heading">
        <div>
          <h2>Trading overview</h2>
          <p>Posted value in the selected period</p>
        </div>
        <div className="chart-legend">
          <span>
            <i className="sale-dot" />
            Sales
          </span>
          <span>
            <i className="purchase-dot" />
            Purchases
          </span>
        </div>
      </header>
      <div
        className="bar-chart"
        role="img"
        aria-label="Sales and purchase values in the selected period"
      >
        {days.map((day) => (
          <div className="bar-day" key={day.from}>
            <div className="bar-pair">
              <div
                className="bar sale-bar"
                style={{ height: `${(Number(day.sale) / max) * 100}%` }}
                title={`${displayDate(day.from)} – ${displayDate(day.to)} sales: ${money(day.sale, data.shop.currency)}`}
              />
              <div
                className="bar purchase-bar"
                style={{ height: `${(Number(day.purchase) / max) * 100}%` }}
                title={`${displayDate(day.from)} – ${displayDate(day.to)} purchases: ${money(day.purchase, data.shop.currency)}`}
              />
            </div>
            <span>
              {day.from.slice(8)}{' '}
              {new Intl.DateTimeFormat('en-IN', {
                month: 'short',
                timeZone: 'Asia/Kolkata',
              }).format(new Date(`${day.from}T12:00:00+05:30`))}
              {day.to !== day.from ? `–${day.to.slice(8)}` : ''}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Transactions({ data, open, search }: ScreenProps & { search: string }) {
  const [filter, setFilter] = useState('all');
  const [documentType, setDocumentType] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const bills = data.bills.filter(
    (b) =>
      (filter === 'all' || b.kind === filter) &&
      (documentType === 'all' || b.documentType === documentType) &&
      (!from || b.date >= from) &&
      (!to || b.date <= to) &&
      `${b.partyName} ${b.number} ${b.lines.map((l) => l.itemName).join(' ')}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  return (
    <>
      <PageHeading
        title="Transactions"
        description="A complete record of your sales and purchases."
        actions={
          <>
            <button className="button" onClick={() => open('purchase')}>
              <ArrowDownLeft size={17} />
              New purchase
            </button>
            <button className="button primary" onClick={() => open('sale')}>
              <Plus size={17} />
              New sale
            </button>
          </>
        }
      />
      <section className="panel">
        <div className="table-toolbar">
          <div className="tabs">
            {['all', 'sale', 'purchase'].map((tab) => (
              <button
                className={filter === tab ? 'active' : ''}
                onClick={() => setFilter(tab)}
                key={tab}
              >
                {tab === 'all' ? 'All transactions' : tab === 'sale' ? 'Sales' : 'Purchases'}
              </button>
            ))}
          </div>
          <select
            className="document-filter"
            aria-label="Bill type filter"
            value={documentType}
            onChange={(e) => setDocumentType(e.target.value)}
          >
            <option value="all">All bill types</option>
            <option value="temp">Temporary bills</option>
            <option value="gst">Genuine GST bills</option>
            <option value="legacy">Existing bills</option>
          </select>
          <div className="date-filters">
            <label>
              From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              To <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
        </div>
        <BillTable bills={bills} data={data} onView={(id) => open({ billId: id })} />
        <div className="panel-footer">{bills.length} matching transactions</div>
      </section>
    </>
  );
}

export function PageHeading({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="page-heading inner-heading">
      <div>
        <div className="eyebrow">YOUR WORKSPACE</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="heading-actions">{actions}</div>
    </div>
  );
}

export function Parties({ data, open, viewLedger }: ScreenProps) {
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const party = data.parties.find((p) => p.id === selected);
  return (
    <>
      <PageHeading
        title="Customers & suppliers"
        description="Keep every relationship and outstanding balance in view."
        actions={
          <button className="button primary" onClick={() => open('party')}>
            <Plus size={17} />
            Add party
          </button>
        }
      />
      <section className="panel">
        <div className="table-toolbar">
          <h2>{data.parties.length} trading partners</h2>
          <input
            className="search-input"
            placeholder="Find a party…"
            aria-label="Find a party"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {data.parties.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Party</th>
                  <th>Phone / Address</th>
                  <th className="numeric">To receive</th>
                  <th className="numeric">To pay</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.parties
                  .filter((p) => p.name.toLowerCase().includes(query.toLowerCase()))
                  .map((p) => (
                    <tr key={p.id}>
                      <td>
                        <button
                          className="table-link"
                          onClick={() => setSelected(selected === p.id ? '' : p.id)}
                        >
                          {p.name}
                        </button>
                        <small className="cell-sub">Customer / supplier</small>
                      </td>
                      <td>
                        {p.phone || '—'}
                        <small className="cell-sub party-address">
                          {p.address || 'Address not added'}
                        </small>
                      </td>
                      <td className="numeric money-cell">{money(p.receivable)}</td>
                      <td className="numeric money-cell">{money(p.payable)}</td>
                      <td>
                        <button className="text-button" onClick={() => open({ editPartyId: p.id })}>
                          Edit details
                        </button>
                        <span> · </span>
                        <button
                          className="text-button"
                          onClick={() => (viewLedger ? viewLedger(p.id) : setSelected(p.id))}
                        >
                          View ledger <ArrowRight size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="Your first trading partner">
            Add a customer or supplier before creating a bill.
          </Empty>
        )}
      </section>
      {party && (
        <div className="party-metal-balances panel">
          <h2>{party.name} · Account balances</h2>
          <p>
            {party.phone} · {party.address}
          </p>
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th>Cash ₹</th>
                <th>Gold fine g</th>
                <th>Silver fine g</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Customer owes shop</td>
                <td>{money(party.balances.saleCash)}</td>
                <td>{grams(party.balances.saleGold)}</td>
                <td>{grams(party.balances.saleSilver)}</td>
              </tr>
              <tr>
                <td>Shop owes supplier</td>
                <td>{money(party.balances.purchaseCash)}</td>
                <td>{grams(party.balances.purchaseGold)}</td>
                <td>{grams(party.balances.purchaseSilver)}</td>
              </tr>
            </tbody>
          </table>
          <p className="footnote">
            Negative balances reverse the direction. Metal balances come from temporary bills; GST
            invoices are settled in money.
          </p>
        </div>
      )}
      {party && (
        <section className="panel ledger-panel">
          <header className="panel-heading">
            <div>
              <h2>{party.name} · Ledger</h2>
              <p>
                Posted bills and their remaining money balances. Receivables and payables stay
                separate.
              </p>
            </div>
            <button className="text-button" onClick={() => setSelected('')}>
              Close ledger
            </button>
          </header>
          <BillTable
            data={data}
            bills={data.bills.filter((b) => b.partyId === party.id)}
            onView={(id) => open({ billId: id })}
          />
        </section>
      )}
    </>
  );
}

export function StockScreen({ data, open }: ScreenProps) {
  const [metal, setMetal] = useState('all');
  return (
    <>
      <PageHeading
        title="Stock & inventory"
        description="Available entered and fine grams, grouped by item and tunch."
        actions={
          <button className="button primary" onClick={() => open('stock')}>
            <Plus size={17} />
            Opening stock
          </button>
        }
      />
      <div className="inventory-totals">
        {(['gold', 'silver'] as Metal[]).map((m) => (
          <div className="panel inventory-total" key={m}>
            <MetalMark metal={m} />
            <div>
              <span>{m === 'gold' ? 'Gold' : 'Silver'} in hand</span>
              <strong>
                {grams(
                  formatUnits(
                    data.stock
                      .filter((s) => s.metal === m)
                      .reduce((sum, s) => sum + parseUnits(s.fineWeight, 8), 0n),
                    8,
                  ),
                )}{' '}
                <small>g fine</small>
              </strong>
            </div>
          </div>
        ))}
      </div>
      <section className="panel">
        <div className="table-toolbar">
          <div className="tabs">
            {['all', 'gold', 'silver'].map((m) => (
              <button key={m} className={metal === m ? 'active' : ''} onClick={() => setMetal(m)}>
                {m === 'all' ? 'All metals' : m === 'gold' ? 'Gold' : 'Silver'}
              </button>
            ))}
          </div>
          <span className="subtle small">Sales require matching item type and tunch</span>
        </div>
        {data.stock.filter((s) => metal === 'all' || s.metal === metal).length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Item type</th>
                  <th>Metal</th>
                  <th className="numeric">Tunch</th>
                  <th className="numeric">Entered weight</th>
                  <th className="numeric">Fine weight</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.stock
                  .filter((s) => metal === 'all' || s.metal === metal)
                  .map((s) => (
                    <tr key={`${s.itemTypeId}:${s.purity}`}>
                      <td className="strong">{s.itemName}</td>
                      <td>
                        <span className="metal-label">
                          <span className={`metal-dot ${s.metal}`} />
                          {s.metal}
                        </span>
                      </td>
                      <td className="numeric">{s.purity}%</td>
                      <td className="numeric">{grams(s.weight)} g</td>
                      <td className="numeric money-cell">{grams(s.fineWeight)} g</td>
                      <td>
                        <span className="badge success">Available</span>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No stock in hand">
            Post a purchase or add your opening quantities to start tracking stock.
          </Empty>
        )}
      </section>
      <p className="footnote">
        Purchases add stock. Sales allocate matching stock in order of receipt. Cancellation
        reverses the original movement.
      </p>
    </>
  );
}

export function Payments({ data, open }: ScreenProps) {
  return (
    <>
      <PageHeading
        title="Payments"
        description="Money received from customers and paid to suppliers."
        actions={
          <button className="button primary" onClick={() => open('payment')}>
            <Plus size={17} />
            Record payment
          </button>
        }
      />
      <section className="panel">
        <header className="panel-heading">
          <div>
            <h2>Payment history</h2>
            <p>Payments settle a bill without changing metal stock.</p>
          </div>
          <History size={18} className="subtle" />
        </header>
        {data.payments.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Party / Bill</th>
                  <th>Date</th>
                  <th>Direction</th>
                  <th>Mode / Reference</th>
                  <th className="numeric">Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <button className="table-link" onClick={() => open({ billId: p.billId })}>
                        {p.partyName}
                      </button>
                      <small className="cell-sub">{p.billNumber}</small>
                    </td>
                    <td>{displayDate(p.date)}</td>
                    <td>
                      <span className={`kind ${p.kind}`}>
                        {p.kind === 'sale' ? 'Received' : 'Paid out'}
                      </span>
                    </td>
                    <td className="capitalize">
                      {p.mode}
                      <small className="cell-sub">{p.reference || '—'}</small>
                    </td>
                    <td className="numeric money-cell">{money(p.amount)}</td>
                    <td>
                      <span className={`badge ${p.reversed ? 'muted' : 'success'}`}>
                        {p.reversed ? 'Reversed' : 'Recorded'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No payments recorded">
            Record a payment against an outstanding sale or purchase bill.
          </Empty>
        )}
      </section>
    </>
  );
}

export function Rates({ data, open }: ScreenProps) {
  return (
    <>
      <PageHeading
        title="Daily metal rates"
        description="One rate per metal, per day. Always priced per fine gram."
        actions={
          <button className="button primary" onClick={() => open('rate')}>
            <Plus size={17} />
            Set daily rate
          </button>
        }
      />
      <RateCards data={data} open={open} />
      <section className="panel ledger-panel">
        <header className="panel-heading">
          <div>
            <h2>Rate history</h2>
            <p>Corrections apply to new bills. Existing bills keep their saved rates.</p>
          </div>
          <CalendarDays size={18} className="subtle" />
        </header>
        {data.rates.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Business date</th>
                  <th>Metal</th>
                  <th className="numeric">Per fine gram</th>
                  <th>Revision saved</th>
                </tr>
              </thead>
              <tbody>
                {data.rates.map((r) => (
                  <tr key={r.id}>
                    <td>{displayDate(r.date)}</td>
                    <td>
                      <span className="metal-label">
                        <span className={`metal-dot ${r.metal}`} />
                        {r.metal}
                      </span>
                    </td>
                    <td className="numeric money-cell">{money(r.amount)}</td>
                    <td>
                      {new Date(r.createdAt).toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="Set your first daily rates">
            Gold and silver rates are entered independently.
          </Empty>
        )}
      </section>
    </>
  );
}

export function Types({ data, open, toggle }: ScreenProps & { toggle: (id: string) => void }) {
  return (
    <>
      <PageHeading
        title="Item types"
        description="Organize the forms of gold and silver your shop trades."
        actions={
          <button className="button primary" onClick={() => open('type')}>
            <Plus size={17} />
            Create item type
          </button>
        }
      />
      <div className="type-columns">
        {(['gold', 'silver'] as Metal[]).map((metal) => (
          <section className="panel" key={metal}>
            <header className="panel-heading">
              <div className="inline-heading">
                <MetalMark metal={metal} />
                <h2>{metal === 'gold' ? 'Gold' : 'Silver'} types</h2>
              </div>
              <span className="count-badge">
                {data.itemTypes.filter((t) => t.metal === metal && t.active).length} active
              </span>
            </header>
            <div className="type-list">
              {data.itemTypes
                .filter((t) => t.metal === metal)
                .map((item) => (
                  <div className="type-item" key={item.id}>
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        {item.active ? 'Available for new entries' : 'Archived · history preserved'}
                      </small>
                    </div>
                    <button
                      className={`button small-button ${!item.active ? 'restore-button' : ''}`}
                      onClick={() => toggle(item.id)}
                    >
                      {item.active ? 'Archive' : 'Restore'}
                    </button>
                  </div>
                ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

export function Backups({
  data,
  open,
  backup,
  busy,
  desktop,
}: ScreenProps & { backup: () => void; busy: boolean; desktop: boolean }) {
  const latest = data.backups.find((b) => b.kind === 'local');
  return (
    <>
      <PageHeading
        title="Backups & recovery"
        description="Keep recovery copies separate from your everyday records."
      />
      <div className="backup-cards">
        <section className="panel backup-option">
          <div className="backup-icon">
            <HardDrive size={23} />
          </div>
          <span className="badge success">Available in desktop app</span>
          <h2>On this computer</h2>
          <p>
            Hourly SQLite snapshots while Karivo is running and the computer is awake. The latest 48
            copies are retained.
          </p>
          <div className="backup-detail">
            <Clock3 size={15} />
            {latest
              ? `Last snapshot ${new Date(latest.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`
              : 'No local snapshots yet'}
          </div>
          <button className="button" disabled={busy || !desktop} onClick={backup}>
            <RefreshCw size={16} className={busy ? 'spin' : ''} />
            {busy ? 'Creating snapshot…' : 'Create snapshot'}
          </button>
          <small>Local snapshots are unencrypted and remain on this disk.</small>
        </section>
        <section className="panel backup-option">
          <div className="backup-icon gold-bg">
            <Download size={23} />
          </div>
          <span className="badge success">Encrypted & portable</span>
          <h2>USB / chosen folder</h2>
          <p>
            Save an encrypted .karivo archive to a pendrive or another folder. Use your recovery
            passphrase to restore on Windows or Mac.
          </p>
          <div className="backup-detail">
            <ShieldCheck size={15} />
            Protected with your backup passphrase
          </div>
          <button className="button primary" disabled={!desktop} onClick={() => open('export')}>
            <Download size={16} />
            Export encrypted backup
          </button>
          <small>Keep your passphrase somewhere safe, away from the backup.</small>
        </section>
        <section className="panel backup-option coming-soon">
          <div className="backup-icon">
            <Cloud size={23} />
          </div>
          <span className="badge muted">Not implemented yet</span>
          <h2>Google Drive</h2>
          <p>
            Automatic off-device backups are planned. No records are currently uploaded to Google
            Drive.
          </p>
          <div className="backup-detail">
            <Cloud size={15} />
            Google OAuth setup and upload queue required
          </div>
          <button className="button" disabled>
            Drive connection unavailable
          </button>
          <small>Use encrypted USB exports for an off-device copy in this build.</small>
        </section>
      </div>
      <section className="panel restore-panel">
        <div className="inline-heading">
          <div className="backup-icon">
            <History size={22} />
          </div>
          <div>
            <h2>Restore a backup</h2>
            <p>
              Replace current records with an encrypted Karivo archive. A local safety snapshot is
              created first.
            </p>
          </div>
        </div>
        <button className="button" disabled={!desktop} onClick={() => open('restore')}>
          Choose backup to restore <ArrowRight size={15} />
        </button>
      </section>
      <section className="panel ledger-panel">
        <header className="panel-heading">
          <div>
            <h2>Backup history</h2>
            <p>Completed snapshots and exports recorded by this installation</p>
          </div>
          <Database size={18} className="subtle" />
        </header>
        {data.backups.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Backup type</th>
                  <th>Protection</th>
                  <th>File location</th>
                  <th>Recovery</th>
                </tr>
              </thead>
              <tbody>
                {data.backups.map((b) => (
                  <tr key={b.id}>
                    <td className="nowrap">
                      {new Date(b.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                    <td>{b.kind === 'local' ? 'Local snapshot' : 'Portable export'}</td>
                    <td>
                      <span className={`badge ${b.encrypted ? 'success' : 'muted'}`}>
                        {b.encrypted ? 'Encrypted' : 'Local only'}
                      </span>
                    </td>
                    <td className="path-cell" title={b.path}>
                      {b.path}
                    </td>
                    <td>
                      {b.kind === 'local' ? (
                        <button
                          className="text-button"
                          disabled={!desktop}
                          onClick={() => open({ localBackupId: b.id })}
                        >
                          Restore snapshot
                        </button>
                      ) : (
                        'Use encrypted restore'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No backups completed yet">
            Completed backups will appear here. A local snapshot alone cannot protect against disk
            failure.
          </Empty>
        )}
      </section>
    </>
  );
}
