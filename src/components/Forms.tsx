import { useState } from 'react';
import { ArrowRight, Check, Download, Info, Printer } from 'lucide-react';
import type { Bill, BillKind, Metal, Snapshot } from '../types';
import { api } from '../lib/api';
import {
  businessDate,
  calculate,
  displayDate,
  grams,
  money,
  outstanding,
  parseUnits,
} from '../lib/calculations';
import { Alert, BillStatus, Brand, Field, Submit, useFormAction } from './ui';
import type { Modal } from './Screens';
import { DocumentForm, BusinessBillView, PartyEditor } from './BillingForms';
import { DocumentPrint } from './Receipts';

export interface FormProps {
  data: Snapshot;
  token: string;
  complete: (task: () => Promise<unknown>, message: string) => Promise<void>;
}
function FormFooter({
  busy,
  label,
  children,
}: {
  busy: boolean;
  label: string;
  children?: React.ReactNode;
}) {
  return (
    <footer className="form-footer">
      {children ?? (
        <small>
          <Check size={13} />
          Saved on this computer
        </small>
      )}
      <Submit busy={busy}>{label}</Submit>
    </footer>
  );
}
function ModeOptions() {
  return (
    <>
      <option value="cash">Cash</option>
      <option value="bank">Bank transfer</option>
      <option value="upi">UPI</option>
      <option value="card">Card</option>
      <option value="other">Other</option>
    </>
  );
}
function TypeOptions({ data }: { data: Snapshot }) {
  return (
    <>
      <option value="">Choose item type</option>
      {(['gold', 'silver'] as Metal[]).map((metal) => (
        <optgroup label={metal === 'gold' ? 'Gold' : 'Silver'} key={metal}>
          {data.itemTypes
            .filter((t) => t.active && t.metal === metal)
            .map((t) => (
              <option value={t.id} key={t.id}>
                {t.name} · {metal}
              </option>
            ))}
        </optgroup>
      ))}
    </>
  );
}

export function RateForm({ data, token, complete }: FormProps) {
  const [metal, setMetal] = useState<Metal>('gold');
  const [date, setDate] = useState(businessDate());
  const [amount, setAmount] = useState('');
  const current = data.rates.find((r) => r.metal === metal && r.date === date);
  const form = useFormAction(async () => {
    calculate('1', '100', amount);
    await complete(
      () => api.saveRate(token, metal, date, amount),
      'Daily rate saved. Existing bills retain their original rates.',
    );
  });
  return (
    <form onSubmit={form.submit} className="form-body">
      {form.error && <Alert>{form.error}</Alert>}
      <div className="form-grid">
        <Field label="Metal">
          <select value={metal} onChange={(e) => setMetal(e.target.value as Metal)}>
            <option value="gold">Gold</option>
            <option value="silver">Silver</option>
          </select>
        </Field>
        <Field label="Business date">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
      </div>
      <Field
        label="Rate per fine gram (₹)"
        hint={
          current
            ? `Current saved rate: ${money(current.amount)}. Saving adds a rate revision.`
            : 'Enter the price of one gram of 100% fine metal.'
        }
      >
        <input
          inputMode="decimal"
          placeholder="0.00"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          required
        />
      </Field>
      <div className="info-note">
        <Info size={17} />
        <p>
          New bills use this rate for the selected date. Previously posted bills will keep their
          saved rates and totals.
        </p>
      </div>
      <FormFooter busy={form.busy} label="Save daily rate" />
    </form>
  );
}

export function PartyForm(props: FormProps) {
  return <PartyEditor {...props} />;
}

export function TypeForm({ token, complete }: FormProps) {
  const [metal, setMetal] = useState<Metal>('gold');
  const [name, setName] = useState('');
  const form = useFormAction(() =>
    complete(() => api.addType(token, metal, name), 'Item type created.'),
  );
  return (
    <form className="form-body" onSubmit={form.submit}>
      {form.error && <Alert>{form.error}</Alert>}
      <Field label="Metal">
        <select value={metal} onChange={(e) => setMetal(e.target.value as Metal)}>
          <option value="gold">Gold</option>
          <option value="silver">Silver</option>
        </select>
      </Field>
      <Field label="Item type name">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Batiya, Bread, Coin"
          maxLength={60}
          required
        />
      </Field>
      <FormFooter busy={form.busy} label="Create item type" />
    </form>
  );
}

export function StockForm({ data, token, complete }: FormProps) {
  const [itemTypeId, setItem] = useState('');
  const [weight, setWeight] = useState('');
  const [purity, setPurity] = useState('');
  const [note, setNote] = useState('');
  let fine = '—';
  try {
    fine = `${calculate(weight, purity, '1').fineWeight} g`;
  } catch {
    /* Incomplete inputs have no preview. */
  }
  const form = useFormAction(() =>
    complete(
      () => api.addOpeningStock(token, { itemTypeId, weight, purity }, note),
      'Opening stock recorded.',
    ),
  );
  return (
    <form className="form-body" onSubmit={form.submit}>
      {form.error && <Alert>{form.error}</Alert>}
      <Field label="Item type">
        <select value={itemTypeId} onChange={(e) => setItem(e.target.value)} required>
          <TypeOptions data={data} />
        </select>
      </Field>
      <div className="form-grid">
        <Field label="Entered weight (g)">
          <input
            inputMode="decimal"
            placeholder="0.000"
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
            required
          />
        </Field>
        <Field label="Tunch / purity (%)">
          <input
            inputMode="decimal"
            placeholder="e.g. 99.9"
            value={purity}
            onChange={(e) => setPurity(e.target.value)}
            required
          />
        </Field>
      </div>
      <div className="calculation-strip">
        <span>Fine metal weight</span>
        <strong>{fine}</strong>
      </div>
      <Field
        label="Opening stock note"
        hint="Opening stock changes quantity only; it does not create a supplier balance."
      >
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Physical stock at business opening"
          maxLength={500}
          required
        />
      </Field>
      <FormFooter busy={form.busy} label="Record opening stock" />
    </form>
  );
}

export function BillForm(props: FormProps & { kind: BillKind }) {
  return <DocumentForm {...props} />;
}

export function PaymentForm({
  data,
  token,
  complete,
  initialBill = '',
}: FormProps & { initialBill?: string }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [billId, setBill] = useState(initialBill);
  const [date, setDate] = useState(businessDate());
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState('cash');
  const [reference, setReference] = useState('');
  const bills = data.bills.filter(
    (b) => b.status === 'posted' && parseUnits(b.total, 2) > parseUnits(b.paid, 2),
  );
  const bill = bills.find((b) => b.id === billId);
  const form = useFormAction(() =>
    complete(
      () => api.recordPayment(token, { requestId, billId, date, amount, mode, reference }),
      'Payment recorded. Outstanding balances updated.',
    ),
  );
  return (
    <form className="form-body" onSubmit={form.submit}>
      {form.error && <Alert>{form.error}</Alert>}
      <Field label="Outstanding bill">
        <select value={billId} onChange={(e) => setBill(e.target.value)} required>
          <option value="">Choose a bill</option>
          {bills.map((b) => (
            <option value={b.id} key={b.id}>
              {b.number} · {b.partyName} · {b.kind === 'sale' ? 'Receive' : 'Pay'}{' '}
              {money(outstanding(b.total, b.paid))}
            </option>
          ))}
        </select>
      </Field>
      {bill && (
        <div className="calculation-strip">
          <span>{bill.kind === 'sale' ? 'To receive from customer' : 'To pay to supplier'}</span>
          <strong>{money(outstanding(bill.total, bill.paid))}</strong>
        </div>
      )}
      <div className="form-grid">
        <Field label="Amount (₹)">
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
            placeholder="0.00"
          />
        </Field>
        <Field label="Payment date">
          <input
            type="date"
            value={date}
            min={bill?.date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </Field>
      </div>
      <Field label="Payment mode">
        <select value={mode} onChange={(e) => setMode(e.target.value)}>
          <ModeOptions />
        </select>
      </Field>
      <Field label="Reference (optional)">
        <input
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          maxLength={200}
          placeholder="Bank reference, receipt number…"
        />
      </Field>
      <FormFooter busy={form.busy} label="Record payment" />
    </form>
  );
}

export function ExportForm({ token, complete }: FormProps) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const form = useFormAction(async () => {
    if (password !== repeat) throw new Error('Backup passphrases do not match.');
    const saved = await api.exportBackup(token, password);
    if (saved) await complete(async () => {}, 'Encrypted backup exported and verified.');
  });
  return (
    <form className="form-body" onSubmit={form.submit}>
      {form.error && <Alert>{form.error}</Alert>}
      <div className="info-note">
        <Download size={19} />
        <p>
          Choose a pendrive or another folder in the next step. Keep this passphrase safely: it is
          needed to restore on a replacement computer.
        </p>
      </div>
      <Field
        label="Backup recovery passphrase"
        hint="At least 12 characters. This can differ from your login password."
      >
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={12}
          maxLength={256}
          required
          autoComplete="new-password"
        />
      </Field>
      <Field label="Confirm passphrase">
        <input
          type="password"
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
          minLength={12}
          maxLength={256}
          required
          autoComplete="new-password"
        />
      </Field>
      <FormFooter busy={form.busy} label="Choose destination & export" />
    </form>
  );
}

export function RestoreForm({
  token,
  onRestored,
  localBackupId,
}: {
  token: string | null;
  onRestored: () => Promise<void>;
  localBackupId?: string;
}) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const form = useFormAction(async () => {
    if (localBackupId && token) {
      await api.restoreLocal(token, localBackupId, confirmation);
      await onRestored();
    } else if (await api.restoreBackup(password, confirmation, token)) await onRestored();
  });
  return (
    <form className="form-body" onSubmit={form.submit}>
      {form.error && <Alert>{form.error}</Alert>}
      <div className="restore-warning">
        <Info size={20} />
        <div>
          <strong>This replaces current records.</strong>
          <p>
            Work saved after the selected backup will be removed from the active database. A local
            safety snapshot is made first if a shop already exists. Sign in with the account stored
            in the restored backup.
          </p>
        </div>
      </div>
      {!localBackupId && (
        <Field label="Backup recovery passphrase">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={256}
            required
            autoComplete="off"
          />
        </Field>
      )}
      <Field label="Type RESTORE to confirm">
        <input
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          pattern="RESTORE"
          placeholder="RESTORE"
          required
          autoComplete="off"
        />
      </Field>
      <FormFooter
        busy={form.busy}
        label={localBackupId ? 'Restore selected snapshot' : 'Choose file & restore'}
      />
    </form>
  );
}

export function LegacyBillView({
  bill,
  data,
  token,
  complete,
  open,
}: FormProps & { bill: Bill; open: (modal: Modal) => void }) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [printError, setPrintError] = useState('');
  const form = useFormAction(() =>
    complete(
      () => api.voidBill(token, bill.id, reason),
      'Bill cancelled. Its stock and monetary movements were reversed.',
    ),
  );
  return (
    <div className="form-body bill-view">
      {printError && <Alert>{printError}</Alert>}
      <div className="bill-view-meta">
        <div>
          <span className={`kind ${bill.kind}`}>{bill.kind === 'sale' ? 'Sale' : 'Purchase'}</span>
          <h3>{bill.partyName}</h3>
          <span>
            {bill.number} · {displayDate(bill.date)}
          </span>
        </div>
        <BillStatus bill={bill} />
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Item / Metal</th>
              <th className="numeric">Weight</th>
              <th className="numeric">Tunch</th>
              <th className="numeric">Fine weight</th>
              <th className="numeric">Rate / g</th>
              <th className="numeric">Value</th>
            </tr>
          </thead>
          <tbody>
            {bill.lines.map((l) => (
              <tr key={l.id}>
                <td>
                  <strong>{l.itemName}</strong>
                  <small className="cell-sub capitalize">{l.metal}</small>
                </td>
                <td className="numeric">{grams(l.weight)} g</td>
                <td className="numeric">{l.purity}%</td>
                <td className="numeric">{grams(l.fineWeight)} g</td>
                <td className="numeric">{money(l.rate)}</td>
                <td className="numeric money-cell">{money(l.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="bill-view-totals">
        <div>
          <span>Total metal value</span>
          <strong>{money(bill.total)}</strong>
        </div>
        <div>
          <span>{bill.kind === 'sale' ? 'Received' : 'Paid'}</span>
          <strong>{money(bill.paid)}</strong>
        </div>
        <div>
          <span>
            {bill.status === 'void' ? 'Status' : bill.kind === 'sale' ? 'To receive' : 'To pay'}
          </span>
          <strong>
            {bill.status === 'void' ? 'Cancelled' : money(outstanding(bill.total, bill.paid))}
          </strong>
        </div>
      </div>
      {bill.note && <p className="bill-note-text">{bill.note}</p>}
      <p className="footnote">
        Metal value only · No taxes or additional charges applied · Rates saved at posting
      </p>
      {data.payments.some((p) => p.billId === bill.id) && (
        <div className="bill-payments">
          <h3>Payments on this bill</h3>
          {data.payments
            .filter((p) => p.billId === bill.id)
            .map((p) => (
              <div key={p.id}>
                <span>
                  {displayDate(p.date)} · <span className="capitalize">{p.mode}</span>
                  {p.reversed ? ' · Reversed' : ''}
                </span>
                <strong>{money(p.amount)}</strong>
              </div>
            ))}
        </div>
      )}
      {cancelling ? (
        <form onSubmit={form.submit} className="cancellation-form">
          {form.error && <Alert>{form.error}</Alert>}
          <div className="restore-warning">
            <Info size={18} />
            <p>
              Cancellation reverses stock and all payments on this bill while preserving its
              history. A purchase can be cancelled only after dependent sales have been reversed.
            </p>
          </div>
          <Field label="Reason for cancellation">
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              maxLength={500}
            />
          </Field>
          <div className="heading-actions">
            <button
              className="button"
              type="button"
              disabled={form.busy}
              onClick={() => setCancelling(false)}
            >
              Keep bill
            </button>
            <Submit busy={form.busy}>Confirm cancellation</Submit>
          </div>
        </form>
      ) : (
        <footer className="form-footer">
          <div>
            {bill.status !== 'void' && (
              <button className="text-button danger-text" onClick={() => setCancelling(true)}>
                Cancel bill
              </button>
            )}
          </div>
          <div className="heading-actions">
            <button
              className="button"
              onClick={async () => {
                try {
                  await api.printBill(token);
                } catch (cause) {
                  setPrintError(String(cause));
                }
              }}
            >
              <Printer size={16} />
              Print bill
            </button>
            {bill.status === 'posted' && Number(outstanding(bill.total, bill.paid)) > 0 && (
              <button className="button primary" onClick={() => open({ paymentBillId: bill.id })}>
                Record payment <ArrowRight size={16} />
              </button>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}

export function LegacyBillPrint({ bill, data }: { bill: Bill; data: Snapshot }) {
  return (
    <article className="print-bill">
      <header>
        <Brand compact />
        <div>
          <h1>{data.shop.name}</h1>
          <p>
            {bill.kind === 'sale' ? 'SALE BILL' : 'PURCHASE BILL'}{' '}
            {bill.status === 'void' ? '· CANCELLED' : ''}
          </p>
        </div>
      </header>
      <div className="print-meta">
        <div>
          <span>{bill.kind === 'sale' ? 'Customer' : 'Supplier'}</span>
          <strong>{bill.partyName}</strong>
        </div>
        <div>
          <span>{bill.number}</span>
          <strong>{displayDate(bill.date)}</strong>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th>Weight (g)</th>
            <th>Tunch (%)</th>
            <th>Fine (g)</th>
            <th>Rate / g</th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          {bill.lines.map((l) => (
            <tr key={l.id}>
              <td>
                {l.itemName} · {l.metal}
              </td>
              <td>{l.weight}</td>
              <td>{l.purity}</td>
              <td>{l.fineWeight}</td>
              <td>{money(l.rate)}</td>
              <td>{money(l.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="print-totals">
        <p>
          <span>Total metal value</span>
          <strong>{money(bill.total)}</strong>
        </p>
        <p>
          <span>{bill.kind === 'sale' ? 'Received' : 'Paid'}</span>
          <strong>{money(bill.paid)}</strong>
        </p>
        <p>
          <span>Outstanding</span>
          <strong>
            {bill.status === 'void' ? 'Cancelled' : money(outstanding(bill.total, bill.paid))}
          </strong>
        </p>
      </div>
      {bill.note && <p>{bill.note}</p>}
      <footer>
        Metal value only. No taxes or additional charges applied.
        <br />
        Fine weight = entered weight × tunch ÷ 100. Rates reflect the saved bill date.
      </footer>
    </article>
  );
}

export function BillView(props: FormProps & { bill: Bill; open: (modal: Modal) => void }) {
  return props.bill.documentType === 'legacy' ? (
    <LegacyBillView {...props} />
  ) : (
    <BusinessBillView {...props} />
  );
}

export function BillPrint(props: { bill: Bill; data: Snapshot }) {
  return props.bill.documentType === 'legacy' ? (
    <LegacyBillPrint {...props} />
  ) : (
    <DocumentPrint {...props} />
  );
}
