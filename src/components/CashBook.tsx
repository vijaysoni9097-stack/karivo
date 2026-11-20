import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, ChevronLeft, ChevronRight } from 'lucide-react';
import type { FormProps } from './Forms';
import type { Modal } from './Screens';
import { PageHeading } from './Screens';
import { api } from '../lib/api';
import { businessDate, displayDate, money, parseUnits } from '../lib/calculations';
import { signedUnits } from '../lib/billing';
import { cashBookReport } from '../lib/cashbook';
import { shiftDate } from '../lib/reports';
import { Alert, Empty, Field, Submit, useFormAction } from './ui';

export function CashBook({
  data,
  token,
  complete,
  open,
  readOnly = false,
}: FormProps & { open: (modal: Modal) => void; readOnly?: boolean }) {
  const [date, setDate] = useState(businessDate());
  const [openingAmount, setOpeningAmount] = useState('');
  const [openingDate, setOpeningDate] = useState(businessDate());
  const form = useFormAction(async () => {
    parseUnits(openingAmount, 2);
    await complete(
      () => api.setOpeningCash(token, { amount: openingAmount, date: openingDate }),
      'Opening cash saved. The cash book will now follow cash received and paid.',
    );
  });
  let report: ReturnType<typeof cashBookReport> | null = null;
  let error = '';
  if (data.cashOpening) {
    try {
      report = cashBookReport(data, date);
    } catch (cause) {
      error = String(cause instanceof Error ? cause.message : cause);
    }
  }
  const currency = data.shop.currency;
  return (
    <>
      <PageHeading
        title="Cash book"
        description="Daily physical cash in hand, based on cash received and cash paid."
      />
      {!data.cashOpening ? (
        <section className="panel cashbook-opening">
          <h2>Set your opening cash</h2>
          <p>
            Enter the cash in hand at the start of the chosen date, before that day’s receipts and
            payments. This is entered once; earlier transactions are outside this opening balance.
          </p>
          <form onSubmit={form.submit}>
            {form.error && <Alert>{form.error}</Alert>}
            <fieldset disabled={readOnly || form.busy}>
              <div className="form-grid">
                <Field label="Opening cash (₹)">
                  <input
                    inputMode="decimal"
                    value={openingAmount}
                    onChange={(e) => setOpeningAmount(e.target.value)}
                    placeholder="0.00"
                    required
                  />
                </Field>
                <Field label="Opening cash date">
                  <input
                    type="date"
                    value={openingDate}
                    max={businessDate()}
                    onChange={(e) => setOpeningDate(e.target.value)}
                    required
                  />
                </Field>
              </div>
              <Submit busy={form.busy}>Set opening cash</Submit>
            </fieldset>
            {readOnly && <p className="footnote">Renew your license to set opening cash.</p>}
          </form>
        </section>
      ) : (
        <>
          <div className="cashbook-date-bar">
            <div className="cashbook-date-controls">
              <button
                className="icon-button"
                aria-label="Previous cash-book day"
                disabled={!date || date <= data.cashOpening.date}
                onClick={() => setDate(shiftDate(date, -1))}
              >
                <ChevronLeft size={18} />
              </button>
              <label>
                Cash book date
                <input
                  type="date"
                  aria-label="Cash book date"
                  min={data.cashOpening.date}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              <button
                className="icon-button"
                aria-label="Next cash-book day"
                disabled={!date}
                onClick={() => setDate(shiftDate(date, 1))}
              >
                <ChevronRight size={18} />
              </button>
              <button className="button" onClick={() => setDate(businessDate())}>
                Today
              </button>
            </div>
            <p>
              Starting cash: <strong>{money(data.cashOpening.amount, currency)}</strong> on{' '}
              {displayDate(data.cashOpening.date)}
            </p>
          </div>
          {error && <Alert>{error}</Alert>}
          {report && (
            <>
              <div className="stats-grid cashbook-stats">
                {[
                  { label: 'Opening cash', value: report.opening, icon: Banknote, color: 'blue' },
                  {
                    label: 'Cash received',
                    value: report.received,
                    icon: ArrowDownLeft,
                    color: 'green',
                  },
                  { label: 'Cash paid', value: report.paid, icon: ArrowUpRight, color: 'gold' },
                  { label: 'Closing cash', value: report.closing, icon: Banknote, color: 'purple' },
                ].map((stat) => (
                  <article className="stat-card" key={stat.label}>
                    <div className="stat-top">
                      <span>{stat.label}</span>
                      <div className={`stat-icon ${stat.color}`}>
                        <stat.icon size={18} />
                      </div>
                    </div>
                    <strong>{money(stat.value, currency)}</strong>
                    <p>{displayDate(date)}</p>
                  </article>
                ))}
              </div>
              {signedUnits(report.closing, 2) < 0n && (
                <Alert>
                  The cash balance is negative. Check the opening cash and recorded cash
                  receipts/payments.
                </Alert>
              )}
              <section className="panel cashbook-table">
                <header className="panel-heading">
                  <div>
                    <h2>Cash movements · {displayDate(date)}</h2>
                    <p>Customer receipts, supplier payments and shop expenses paid in cash</p>
                  </div>
                </header>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Particulars</th>
                        <th>Bill / Reference</th>
                        <th className="numeric">Cash in</th>
                        <th className="numeric">Cash out</th>
                        <th className="numeric">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="ledger-balance-row">
                        <th>Opening balance</th>
                        <td />
                        <td />
                        <td />
                        <td className="numeric">{money(report.opening, currency)}</td>
                      </tr>
                      {report.entries.map((entry) => (
                        <tr key={entry.id}>
                          <td>
                            <strong>{entry.partyName}</strong>
                            <small className="cell-sub">
                              {entry.kind === 'sale'
                                ? 'Cash received'
                                : entry.kind === 'expense'
                                  ? 'Expense paid'
                                  : 'Cash paid'}
                            </small>
                          </td>
                          <td>
                            {entry.billId ? (
                              <button
                                className="table-link"
                                onClick={() => open({ billId: entry.billId! })}
                              >
                                {entry.billNumber}
                              </button>
                            ) : (
                              <span>Expense</span>
                            )}
                            {entry.reference && (
                              <small className="cell-sub">{entry.reference}</small>
                            )}
                          </td>
                          <td className="numeric">{money(entry.cashIn, currency)}</td>
                          <td className="numeric">{money(entry.cashOut, currency)}</td>
                          <td className="numeric">{money(entry.balance, currency)}</td>
                        </tr>
                      ))}
                      <tr className="ledger-balance-row">
                        <th>Closing balance</th>
                        <td>{report.entries.length} cash movements</td>
                        <td className="numeric">{money(report.received, currency)}</td>
                        <td className="numeric">{money(report.paid, currency)}</td>
                        <td className="numeric">{money(report.closing, currency)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                {!report.entries.length && (
                  <Empty title="No cash movements on this date">
                    The opening cash carries forward to the closing balance.
                  </Empty>
                )}
              </section>
              <p className="footnote cashbook-note">
                Cash receipts, supplier cash payments and cash expenses affect this book. Unpaid
                bill amounts, bank transfers, UPI, card payments and fine-metal balances are
                separate. Cancelled bills reversed payments and cancelled expenses are excluded.
              </p>
            </>
          )}
        </>
      )}
    </>
  );
}
