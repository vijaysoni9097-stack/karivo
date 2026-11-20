import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AlertCircle, Check, ChevronRight, Diamond, LoaderCircle, X } from 'lucide-react';
import type { Bill, Metal, Snapshot } from '../types';
import { displayDate, grams, money, outstanding } from '../lib/calculations';

export function LicenseNotice() {
  return (
    <span className="license-footer-notice">
      Licensed software. Use requires a valid license. Unauthorized use, copying, or distribution,
      or unlawful handling of personal data, may result in action under applicable law. (c)
      EngineerSquare.
    </span>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? 'brand-compact' : ''}`}>
      <img src="/karivo.svg" alt="" />
      <div>
        <strong>
          KARIVO<span>®</span>
        </strong>
        {!compact && <small>GOLD & SILVER</small>}
      </div>
    </div>
  );
}
export function MetalMark({ metal }: { metal: Metal }) {
  return (
    <span className={`metal-mark ${metal}`}>
      <Diamond size={19} strokeWidth={1.6} />
    </span>
  );
}
export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-symbol">
        <Diamond size={26} strokeWidth={1.3} />
      </div>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}
export function Alert({ children }: { children: ReactNode }) {
  return (
    <div className="alert" role="alert">
      <AlertCircle size={17} />
      <span>{children}</span>
    </div>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Submit({
  busy,
  disabled = false,
  children,
}: {
  busy: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button className="button primary" type="submit" disabled={busy || disabled}>
      {busy ? <LoaderCircle size={17} className="spin" /> : <Check size={17} />}
      {busy ? 'Saving…' : children}
    </button>
  );
}
export function useFormAction(action: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(String(cause instanceof Error ? cause.message : cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return { busy, error, submit };
}
export function Dialog({
  title,
  subtitle,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const root = ref.current!;
    const focusables = () => [
      ...root.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
      ),
    ];
    (focusables()[0] ?? root).focus();
    const keydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
      if (e.key === 'Tab') {
        const items = focusables();
        const first = items[0];
        const last = items.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', keydown);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', keydown);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, []);
  return (
    <div className="modal-backdrop">
      <div
        className={`dialog ${wide ? 'dialog-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        tabIndex={-1}
        ref={ref}
      >
        <header className="dialog-header">
          <div>
            <h2 id="dialog-title">{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button" aria-label="Close dialog" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function BillStatus({ bill }: { bill: Bill }) {
  if (bill.status === 'posted' && bill.documentType === 'temp')
    return <span className="badge warning">Account posted</span>;
  if (bill.status === 'void') return <span className="badge muted">Cancelled</span>;
  if (Number(outstanding(bill.total, bill.paid)) === 0)
    return (
      <span className="badge success">
        <span />
        Paid
      </span>
    );
  return (
    <span className={`badge ${Number(bill.paid) > 0 ? 'warning' : 'muted'}`}>
      <span />
      {Number(bill.paid) > 0 ? 'Part paid' : 'Unpaid'}
    </span>
  );
}
export function BillTable({
  bills,
  data,
  onView,
  compact = false,
}: {
  bills: Bill[];
  data: Snapshot;
  onView: (id: string) => void;
  compact?: boolean;
}) {
  if (!bills.length)
    return (
      <Empty title="No transactions yet">Your posted purchases and sales will appear here.</Empty>
    );
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Transaction / Party</th>
            <th>Type</th>
            {!compact && <th>Date</th>}
            <th>Metal / Fine weight</th>
            <th className="numeric">Amount</th>
            <th>Status</th>
            <th>
              <span className="sr-only">View bill</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {bills.map((bill) => (
            <tr key={bill.id}>
              <td>
                <button className="table-link" onClick={() => onView(bill.id)}>
                  {bill.partyName}
                </button>
                <small className="cell-sub">
                  {bill.number} ·{' '}
                  {bill.documentType === 'temp'
                    ? 'Temporary'
                    : bill.documentType === 'gst'
                      ? 'GST'
                      : 'Existing'}
                </small>
              </td>
              <td>
                <span className={`kind ${bill.kind}`}>
                  {bill.kind === 'sale' ? 'Sale' : 'Purchase'}
                </span>
              </td>
              {!compact && <td className="nowrap">{displayDate(bill.date)}</td>}
              <td>
                <div className="metal-cell">
                  <span className={`metal-dot ${bill.lines[0]?.metal}`} />
                  <span>
                    {bill.lines.length === 1
                      ? `${bill.lines[0].metal === 'gold' ? 'Gold' : 'Silver'}`
                      : `${bill.lines.length} items`}
                  </span>
                </div>
                <small className="cell-sub">
                  {bill.lines.length === 1
                    ? `${grams(bill.lines[0].fineWeight)} g fine`
                    : 'View bill for weights'}
                </small>
              </td>
              <td className="numeric money-cell">{money(bill.total, data.shop.currency)}</td>
              <td>
                <BillStatus bill={bill} />
              </td>
              <td>
                <button
                  className="icon-button"
                  aria-label={`View ${bill.number}`}
                  onClick={() => onView(bill.id)}
                >
                  <ChevronRight size={16} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
