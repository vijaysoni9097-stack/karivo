import { useState } from 'react';
import { Plus, ReceiptIndianRupee } from 'lucide-react';
import type { FormProps } from './Forms';
import { PageHeading } from './Screens';
import { DateRangeFilter } from './DateRangeFilter';
import { Alert, Empty, Field, Submit, useFormAction } from './ui';
import { api } from '../lib/api';
import { businessDate, displayDate, money } from '../lib/calculations';
import { datePreset, dateRangeError } from '../lib/reports';
import {
  expenseCategories,
  expensePaymentModes,
  expenseReport,
  normalizeExpense,
} from '../lib/expenses';

export function Expenses({
  data,
  token,
  complete,
  readOnly = false,
}: FormProps & { readOnly?: boolean }) {
  const [range, setRange] = useState(() => datePreset('month'));
  const [filterCategory, setFilterCategory] = useState('');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [date, setDate] = useState(businessDate());
  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState('cash');
  const [payee, setPayee] = useState('');
  const [note, setNote] = useState('');
  const [cancelId, setCancelId] = useState('');
  const [reason, setReason] = useState('');
  const categories = [
    ...new Set([...expenseCategories, ...data.expenses.map((expense) => expense.category)]),
  ];
  const error = dateRangeError(range);
  const report = error ? null : expenseReport(data.expenses, range, filterCategory, query);
  const form = useFormAction(async () => {
    const input = normalizeExpense({ requestId, date, category, amount, mode, payee, note });
    await complete(
      () => api.addExpense(token, input),
      'Expense saved. Cash expenses are included in the cash book.',
    );
    setRequestId(crypto.randomUUID());
    setAmount('');
    setPayee('');
    setNote('');
    setAdding(false);
    setRange({ from: date, to: date });
    setFilterCategory('');
    setQuery('');
  });
  const cancellation = useFormAction(async () => {
    await complete(
      () => api.cancelExpense(token, cancelId, reason),
      'Expense cancelled. Its cash effect has been removed.',
    );
    setCancelId('');
    setReason('');
  });
  const selected = data.expenses.find((expense) => expense.id === cancelId);
  return (
    <>
      <PageHeading
        title="Expenses"
        description="Record shop expenses and see where the money goes."
        actions={
          <button
            className="button primary"
            disabled={readOnly || adding}
            onClick={() => {
              setAdding(true);
              setCancelId('');
            }}
          >
            <Plus size={17} />
            New expense
          </button>
        }
      />
      {adding && (
        <section className="panel expense-entry">
          <h2>New expense</h2>
          <p className="footnote">
            Choose a category or type your own. Record an expense once it has been paid.
          </p>
          <form onSubmit={form.submit}>
            {form.error && <Alert>{form.error}</Alert>}
            <fieldset disabled={readOnly || form.busy}>
              <div className="form-grid">
                <Field label="Expense date">
                  <input
                    type="date"
                    value={date}
                    max={businessDate()}
                    onChange={(e) => setDate(e.target.value)}
                    required
                  />
                </Field>
                <Field
                  label="Expense category"
                  hint="AC, rent, bills, festival gifts, or your own category."
                >
                  <input
                    list="expense-category-suggestions"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    maxLength={80}
                    placeholder="Choose or enter a category"
                    required
                  />
                  <datalist id="expense-category-suggestions">
                    {categories.map((value) => (
                      <option key={value} value={value} />
                    ))}
                  </datalist>
                </Field>
                <Field label="Expense amount (₹)">
                  <input
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    required
                  />
                </Field>
                <Field label="Payment mode">
                  <select value={mode} onChange={(e) => setMode(e.target.value)}>
                    {expensePaymentModes.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Paid to (optional)">
                  <input
                    value={payee}
                    onChange={(e) => setPayee(e.target.value)}
                    maxLength={120}
                    placeholder="Person or business"
                  />
                </Field>
                <Field label="Expense notes">
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={500}
                    placeholder="Details or payment reference (optional)"
                  />
                </Field>
              </div>
              <p className="footnote">
                Cash payments reduce cash in hand. Bank, UPI and card expenses are tracked
                separately.
              </p>
              <div className="expense-form-actions">
                <Submit busy={form.busy}>Save expense</Submit>
                <button type="button" className="button" onClick={() => setAdding(false)}>
                  Close
                </button>
              </div>
            </fieldset>
          </form>
        </section>
      )}
      {selected && (
        <section className="panel expense-entry">
          <h2>Cancel expense</h2>
          <p>
            {selected.category} · {money(selected.amount, data.shop.currency)} ·{' '}
            {displayDate(selected.date)}
          </p>
          <p className="footnote">
            The record stays in history. Its amount is excluded from expenses and the cash book.
          </p>
          <form onSubmit={cancellation.submit}>
            {cancellation.error && <Alert>{cancellation.error}</Alert>}
            <fieldset disabled={readOnly || cancellation.busy}>
              <Field label="Cancellation reason">
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={300}
                  required
                />
              </Field>
              <div className="expense-form-actions">
                <Submit busy={cancellation.busy}>Confirm cancellation</Submit>
                <button type="button" className="button" onClick={() => setCancelId('')}>
                  Keep expense
                </button>
              </div>
            </fieldset>
          </form>
        </section>
      )}
      <DateRangeFilter id="expenses" value={range} onChange={setRange} />
      <div className="expense-filters">
        <Field label="Filter category">
          <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
            <option value="">All categories</option>
            {categories.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Search expenses">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Category, payee or notes"
          />
        </Field>
      </div>
      {report && (
        <>
          <div className="stats-grid expense-stats">
            {[
              ['Total expenses', report.total, `${report.count} paid expenses`],
              ['Cash expenses', report.cash, 'Included in cash paid in the cash book'],
              ['Non-cash expenses', report.nonCash, 'Bank, UPI, card and other modes'],
            ].map(([label, value, hint]) => (
              <article className="stat-card" key={label}>
                <div className="stat-top">
                  <span>{label}</span>
                  <ReceiptIndianRupee size={18} />
                </div>
                <strong>{money(value, data.shop.currency)}</strong>
                <p>{hint}</p>
              </article>
            ))}
          </div>
          <section className="panel expense-table">
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Category / Details</th>
                    <th>Paid to</th>
                    <th>Payment mode</th>
                    <th className="numeric">Amount</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((expense) => (
                    <tr
                      key={expense.id}
                      className={expense.status === 'void' ? 'expense-cancelled' : ''}
                    >
                      <td>{displayDate(expense.date)}</td>
                      <td>
                        <strong>{expense.category}</strong>
                        {expense.note && <small className="cell-sub">{expense.note}</small>}
                        {expense.cancellationReason && (
                          <small className="cell-sub">
                            Cancelled: {expense.cancellationReason}
                          </small>
                        )}
                      </td>
                      <td>{expense.payee || '—'}</td>
                      <td>
                        {expensePaymentModes.find(([value]) => value === expense.mode)?.[1] ??
                          expense.mode}
                      </td>
                      <td className="numeric">{money(expense.amount, data.shop.currency)}</td>
                      <td>{expense.status === 'void' ? 'Cancelled' : 'Paid'}</td>
                      <td>
                        {expense.status === 'posted' && (
                          <button
                            className="text-button"
                            disabled={readOnly || form.busy || cancellation.busy}
                            aria-label={`Cancel expense for ${expense.category}`}
                            onClick={() => {
                              setCancelId(expense.id);
                              setReason('');
                              setAdding(false);
                            }}
                          >
                            Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!report.rows.length && (
              <Empty title="No expenses in this selection">
                Add an expense or change the date and category filters.
              </Empty>
            )}
          </section>
        </>
      )}
    </>
  );
}
