import { useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ArrowLeft, Printer, Search } from 'lucide-react';
import type { OpeningBalances, Snapshot } from '../types';
import { signedUnits } from '../lib/billing';
import { displayDate, formatUnits, grams, money } from '../lib/calculations';
import {
  combinedLedger,
  datePreset,
  dateRangeError,
  netBalances,
  partyLedgerSummary,
  type DateRange,
  type NetBalances,
} from '../lib/reports';
import { DateRangeFilter } from './DateRangeFilter';
import { Alert, Empty } from './ui';
import { PageHeading, type Modal } from './Screens';

type Summary = ReturnType<typeof partyLedgerSummary>[number];
const columns = ['gold', 'silver', 'cash'] as const;
function Amounts({ value, currency }: { value: NetBalances; currency: string }) {
  return (
    <>
      {columns.map((key) => (
        <td
          className={`numeric ${signedUnits(value[key], key === 'cash' ? 2 : 8) < 0n ? 'ledger-negative' : ''}`}
          key={key}
        >
          {key === 'cash' ? money(value[key], currency) : grams(value[key])}
        </td>
      ))}
    </>
  );
}
function AmountHeadings() {
  return (
    <>
      <th className="numeric">Gold fine g</th>
      <th className="numeric">Silver fine g</th>
      <th className="numeric">Cash</th>
    </>
  );
}
function total(values: NetBalances[]): NetBalances {
  return Object.fromEntries(
    columns.map((key) => {
      const scale = key === 'cash' ? 2 : 8;
      return [
        key,
        formatUnits(
          values.reduce((sum, value) => sum + signedUnits(value[key], scale), 0n),
          scale,
          scale !== 2,
        ),
      ];
    }),
  ) as NetBalances;
}
function BalanceTable({
  rows,
  currency,
  select,
}: {
  rows: Summary[];
  currency: string;
  select?: (id: string) => void;
}) {
  return (
    <div className="table-scroll">
      <table className="combined-ledger-table">
        <thead>
          <tr>
            <th rowSpan={2}>Particulars / Party</th>
            <th className="ledger-group debit" colSpan={3}>
              Naam · Debit in period
            </th>
            <th className="ledger-group credit" colSpan={3}>
              Jama · Credit in period
            </th>
            <th className="ledger-group" colSpan={3}>
              Closing balance
            </th>
          </tr>
          <tr>
            <AmountHeadings />
            <AmountHeadings />
            <AmountHeadings />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.party.id}>
              <td>
                {select ? (
                  <button className="table-link" onClick={() => select(row.party.id)}>
                    {row.party.name}
                  </button>
                ) : (
                  <strong>{row.party.name}</strong>
                )}
                <small className="cell-sub">
                  {row.party.phone || '—'}
                  {row.party.address ? ` · ${row.party.address}` : ''}
                </small>
              </td>
              <Amounts value={row.debit} currency={currency} />
              <Amounts value={row.credit} currency={currency} />
              <Amounts value={row.net} currency={currency} />
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>
              Total · {rows.length} {rows.length === 1 ? 'party' : 'parties'}
            </th>
            <Amounts value={total(rows.map((r) => r.debit))} currency={currency} />
            <Amounts value={total(rows.map((r) => r.credit))} currency={currency} />
            <Amounts value={total(rows.map((r) => r.net))} currency={currency} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
function AccountBalances({ value, currency }: { value: OpeningBalances; currency: string }) {
  return (
    <div className="ledger-account-balances">
      <h3>Separate accounts at closing</h3>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Account</th>
              <AmountHeadings />
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Customer account · party owes shop</td>
              <Amounts
                value={{ cash: value.saleCash, gold: value.saleGold, silver: value.saleSilver }}
                currency={currency}
              />
            </tr>
            <tr>
              <td>Supplier account · shop owes party</td>
              <Amounts
                value={{
                  cash: value.purchaseCash,
                  gold: value.purchaseGold,
                  silver: value.purchaseSilver,
                }}
                currency={currency}
              />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
function DetailTable({
  data,
  range,
  partyId,
  onBill,
}: {
  data: Snapshot;
  range: DateRange;
  partyId: string;
  onBill?: (id: string) => void;
}) {
  const ledger = combinedLedger(data, range, partyId);
  const currency = data.shop.currency;
  return (
    <>
      <div className="table-scroll">
        <table className="ledger-detail-table">
          <thead>
            <tr>
              <th rowSpan={2}>Date</th>
              <th rowSpan={2}>Particulars</th>
              <th className="ledger-group" colSpan={3}>
                Movement (+ debit / − credit)
              </th>
              <th className="ledger-group" colSpan={3}>
                Running balance
              </th>
            </tr>
            <tr>
              <AmountHeadings />
              <AmountHeadings />
            </tr>
          </thead>
          <tbody>
            <tr className="ledger-balance-row">
              <td>{range.from ? displayDate(range.from) : 'Start'}</td>
              <th>Opening balance</th>
              <td colSpan={3}>Before selected period</td>
              <Amounts value={netBalances(ledger.opening)} currency={currency} />
            </tr>
            {ledger.rows.map((row) => (
              <tr key={row.id}>
                <td className="nowrap">{displayDate(row.date)}</td>
                <td>
                  {onBill ? (
                    <button className="table-link" onClick={() => onBill(row.billId)}>
                      {row.billNumber}
                    </button>
                  ) : (
                    <strong>{row.billNumber}</strong>
                  )}
                  <small className="cell-sub">{row.description}</small>
                </td>
                <Amounts value={netBalances(row.delta)} currency={currency} />
                <Amounts value={netBalances(row.balance)} currency={currency} />
              </tr>
            ))}
            <tr className="ledger-balance-row">
              <td>{range.to ? displayDate(range.to) : 'Latest'}</td>
              <th>Closing balance</th>
              <td colSpan={3}>{ledger.rows.length} entries in period</td>
              <Amounts value={netBalances(ledger.closing)} currency={currency} />
            </tr>
          </tbody>
        </table>
      </div>
      {!ledger.rows.length && (
        <p className="ledger-no-movements">
          No movements in this period. Any earlier balance is carried forward.
        </p>
      )}
      <AccountBalances value={ledger.closing} currency={currency} />
    </>
  );
}
export function Ledger({
  data,
  open,
  print,
  initialPartyId = '',
}: {
  data: Snapshot;
  open: (modal: Modal) => void;
  print: () => Promise<void>;
  initialPartyId?: string;
}) {
  const [range, setRange] = useState<DateRange>(() => datePreset('today'));
  const [query, setQuery] = useState('');
  const [partyId, setPartyId] = useState(initialPartyId);
  const [hideZero, setHideZero] = useState(false);
  const [printMode, setPrintMode] = useState<'balance' | 'detail' | null>(null);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState('');
  const error = dateRangeError(range);
  const rows = error
    ? []
    : partyLedgerSummary(data, range).filter((row) => {
        const p = row.party;
        return (
          (!partyId || p.id === partyId) &&
          `${p.name} ${p.phone} ${p.address}`.toLowerCase().includes(query.trim().toLowerCase()) &&
          (!hideZero ||
            columns.some((key) => signedUnits(row.net[key], key === 'cash' ? 2 : 8) !== 0n))
        );
      });
  const party = data.parties.find((p) => p.id === partyId);
  const period = `${range.from ? displayDate(range.from) : 'Beginning'} – ${range.to ? displayDate(range.to) : 'All dates'}`;
  async function printReport(mode: 'balance' | 'detail') {
    setPrintError('');
    flushSync(() => {
      setPrintMode(mode);
      setPrinting(true);
    });
    try {
      await print();
    } catch (cause) {
      setPrintError(String(cause));
    } finally {
      setPrinting(false);
    }
  }
  const notes = (
    <p className="ledger-notes">
      Positive closing balance: Party se shop ko lena hai. Negative: Shop ko party ko dena hai.
      Closing balance mein opening balance aur pehle ki sabhi posted entries included hain. Customer
      aur supplier ke accounts alag-alag rehte hain; yeh report unhe settle ya aapas mein adjust
      nahi karti. Cancelled bills aur reverse ki gayi payments included nahi hain.
    </p>
  );
  return (
    <>
      <PageHeading
        title="Combined ledger"
        description="Party balances and movements together, for any date range."
        actions={
          <>
            <button
              className="button"
              disabled={!!error || !rows.length || printing}
              onClick={() => void printReport('balance')}
            >
              <Printer size={16} />
              Print balance
            </button>
            <button
              className="button primary"
              disabled={!!error || !rows.length || printing}
              onClick={() => void printReport('detail')}
            >
              <Printer size={16} />
              Print detail
            </button>
          </>
        }
      />
      <DateRangeFilter
        id="ledger"
        value={range}
        onChange={(value) => {
          setPrintMode(null);
          setRange(value);
        }}
      />
      {printError && <Alert>{printError}</Alert>}
      <section className="panel">
        <div className="table-toolbar ledger-toolbar">
          <label className="ledger-party-filter">
            Party
            <select
              aria-label="Ledger party"
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
            >
              <option value="">All parties</option>
              {data.parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="ledger-search">
            <Search size={16} />
            <input
              className="search-input"
              placeholder="Find party, phone or area…"
              aria-label="Find ledger party or area"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label className="ledger-zero-filter">
            <input
              type="checkbox"
              checked={hideZero}
              onChange={(e) => setHideZero(e.target.checked)}
            />
            Hide zero balances
          </label>
        </div>
        {!error &&
          (rows.length ? (
            <BalanceTable rows={rows} currency={data.shop.currency} select={setPartyId} />
          ) : (
            <Empty title="No matching parties">
              Change your search or show zero balances to see more accounts.
            </Empty>
          ))}
        <footer className="panel-footer">
          {error
            ? 'Select a valid date range to view this report.'
            : `${rows.length} ${rows.length === 1 ? 'party' : 'parties'} · ${period}`}
        </footer>
      </section>
      {!error && notes}
      {party && !error && (
        <section className="panel ledger-panel">
          <header className="panel-heading">
            <div>
              <h2>{party.name} · Detailed ledger</h2>
              <p>
                {party.phone || 'No phone added'}
                {party.address ? ` · ${party.address}` : ''}
              </p>
            </div>
            <button className="text-button" onClick={() => setPartyId('')}>
              <ArrowLeft size={15} />
              All parties
            </button>
          </header>
          <DetailTable
            data={data}
            range={range}
            partyId={party.id}
            onBill={(id) => {
              setPrintMode(null);
              open({ billId: id });
            }}
          />
        </section>
      )}
      {printMode &&
        !error &&
        createPortal(
          <div id="print-root">
            <article className="ledger-print">
              <header>
                <h1>{data.shop.name}</h1>
                <p>
                  {data.shop.address} · {data.shop.phone}
                </p>
                <h2>
                  Combined ledger ·{' '}
                  {printMode === 'balance' ? 'Balance summary' : 'Detailed statement'}
                </h2>
                <p>{period}</p>
              </header>
              <BalanceTable rows={rows} currency={data.shop.currency} />
              {notes}
              {printMode === 'detail' &&
                rows.map((row) => (
                  <section className="ledger-print-party" key={row.party.id}>
                    <h2>{row.party.name}</h2>
                    <p>
                      {row.party.phone} · {row.party.address}
                    </p>
                    <DetailTable data={data} range={range} partyId={row.party.id} />
                  </section>
                ))}
            </article>
          </div>,
          document.body,
        )}
    </>
  );
}
