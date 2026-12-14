import { DriveBackupReminder } from './components/DriveBackup';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  ArrowRightLeft,
  Box,
  BookOpen,
  Banknote,
  CheckCircle2,
  CloudOff,
  Database,
  Gem,
  Gift,
  LayoutDashboard,
  LoaderCircle,
  KeyRound,
  LogOut,
  ReceiptIndianRupee,
  Search,
  Settings2,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { Boot, LicenseStatus, Session, Snapshot } from './types';
import { api, isDesktop } from './lib/api';
import { PartyEditor, ShopSettings } from './components/BillingForms';
import { ActivationScreen, LicensePanel, licenseDate } from './components/Licensing';
import { Ledger } from './components/Ledger';
import { CashBook } from './components/CashBook';
import { Expenses } from './components/Expenses';
import { RateHistory } from './components/RateHistory';
import { ProductOffers } from './components/ProductOffers';
import { businessDate, displayDate } from './lib/calculations';
import { Alert, Brand, Dialog, Field, LicenseNotice, Submit, useFormAction } from './components/ui';
import {
  Backups,
  Overview,
  Parties,
  Payments,
  StockScreen,
  Transactions,
  Types,
  type Modal,
  type Route,
} from './components/Screens';
import {
  BillForm,
  BillPrint,
  BillView,
  ExportForm,
  PartyForm,
  PaymentForm,
  RestoreForm,
  StockForm,
  TypeForm,
} from './components/Forms';

const routes = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'transactions', label: 'Transactions', icon: ArrowRightLeft },
  { id: 'ledger', label: 'Combined ledger', icon: BookOpen },
  { id: 'cashbook', label: 'Cash book', icon: Banknote },
  { id: 'expenses', label: 'Expenses', icon: ReceiptIndianRupee },
  { id: 'parties', label: 'Customers & suppliers', icon: Users },
  { id: 'stock', label: 'Stock & inventory', icon: Box },
  { id: 'payments', label: 'Payments', icon: Wallet },
  { id: 'rates', label: 'Rate history', icon: Gem },
  { id: 'types', label: 'Item types', icon: Settings2 },
  { id: 'backups', label: 'Backups & recovery', icon: Database },
  { id: 'offers', label: 'Offers & updates', icon: Gift },
  { id: 'settings', label: 'Shop & GST settings', icon: Settings2 },
  { id: 'license', label: 'License & activation', icon: KeyRound },
] as const;

export default function App() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [initialError, setInitialError] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [data, setData] = useState<Snapshot | null>(null);
  const [route, setRoute] = useState<Route>('overview');
  const [ledgerPartyId, setLedgerPartyId] = useState('');
  const [modal, setModal] = useState<Modal>(null);
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState('');
  const [backupError, setBackupError] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [readOnlyAcknowledged, setReadOnlyAcknowledged] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const initialize = useCallback(async () => {
    setInitialError('');
    try {
      const result = await api.boot();
      if (isDesktop && !result.license)
        throw new Error('The desktop license status could not be loaded. Restart Karivo.');
      setBoot(result);
      if (!isDesktop) {
        const preview = await api.login('', '');
        setData(await api.snapshot(preview.token));
        setSession(preview);
      }
    } catch (cause) {
      setInitialError(String(cause));
    }
  }, []);
  useEffect(() => {
    void initialize();
  }, [initialize]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 6500);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);
  useEffect(() => {
    if (!isDesktop) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/event').then(async ({ listen }) => {
      const stop = await listen<string>('backup-error', (event) => setBackupError(event.payload));
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  useEffect(() => {
    if (!session || !isDesktop) return;
    const timer = window.setInterval(() => {
      void (async () => {
        const license = await api.licenseStatus();
        setBoot((previous) => (previous ? { ...previous, license } : previous));
        if (!license.canRead) {
          setSession(null);
          setData(null);
          setModal(null);
          return;
        }
        setData(await api.snapshot(session.token));
      })().catch((cause) => setBackupError(`Could not refresh workspace: ${String(cause)}`));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [session]);

  async function acceptSession(value: Session) {
    const firstSetup = isDesktop && boot !== null && !boot.initialized;
    const snapshot = await api.snapshot(value.token);
    setData(snapshot);
    setSession(value);
    setRoute(firstSetup ? 'settings' : 'overview');
    if (isDesktop) {
      setBoot(await api.boot());
      if (firstSetup) setToast('Shop created. Add your business contact and GST details here.');
    }
  }
  async function licenseChanged(license: LicenseStatus) {
    const current = await api.boot();
    setBoot({ ...current, license });
    if (!license.canRead) {
      setSession(null);
      setData(null);
      setModal(null);
    }
    if (license.canWrite) setReadOnlyAcknowledged(false);
    if (license.canWrite && !session) {
      setToast(
        current.initialized
          ? 'License activated. Sign in to your shop to continue.'
          : 'License activated. Set up your shop to continue.',
      );
    }
  }
  function openModal(next: Modal) {
    const readAction =
      next === null || next === 'export' || (typeof next === 'object' && 'billId' in next);
    if (isDesktop && boot?.license && !boot.license.canWrite && !readAction) {
      setRoute('license');
      setToast(
        'Renew your license to add or change records. Existing records and backup export remain available.',
      );
      return;
    }
    setModal(next);
  }
  async function complete(
    task: () => Promise<unknown>,
    message: string,
    options?: { keepOpen?: boolean },
  ) {
    try {
      await task();
    } catch (cause) {
      const message = String(cause instanceof Error ? cause.message : cause);
      if (isDesktop && message.includes('LICENSE_REQUIRED:')) {
        await licenseChanged(await api.licenseStatus());
        throw new Error(message.replace('LICENSE_REQUIRED: ', ''));
      }
      throw cause;
    }
    if (session) setData(await api.snapshot(session.token));
    if (!options?.keepOpen) setModal(null);
    setToast(message);
  }
  async function restored() {
    setModal(null);
    setSession(null);
    setData(null);
    setBoot(await api.boot());
    setToast('Backup restored. Sign in with the account from the backup.');
  }
  async function logout() {
    if (!session) return;
    try {
      await api.logout(session.token);
      setSession(null);
      setData(null);
      setSearch('');
      setModal(null);
    } catch (cause) {
      setToast(String(cause));
    }
  }
  async function localBackup() {
    if (!session || backupBusy) return;
    setBackupBusy(true);
    try {
      await api.localBackup(session.token);
      setData(await api.snapshot(session.token));
      setBackupError('');
      setToast('Local snapshot created and verified.');
    } catch (cause) {
      setBackupError(String(cause));
    } finally {
      setBackupBusy(false);
    }
  }
  const notice = toast && (
    <div className="toast" role="status">
      <CheckCircle2 size={18} />
      <span>{toast}</span>
      <button
        className="icon-button"
        aria-label="Dismiss notification"
        onClick={() => setToast('')}
      >
        <X size={16} />
      </button>
    </div>
  );
  if (initialError)
    return (
      <div className="loading-screen">
        <Brand />
        <Alert>{initialError}</Alert>
        <button className="button primary" onClick={() => void initialize()}>
          Try again
        </button>
      </div>
    );
  if (!boot)
    return (
      <div className="loading-screen">
        <Brand />
        <LoaderCircle className="spin" size={24} />
        <p>Opening Karivo…</p>
      </div>
    );
  if (
    isDesktop &&
    boot.license &&
    (!boot.license.canRead || (!boot.license.canWrite && !session && !readOnlyAcknowledged))
  ) {
    return (
      <ActivationScreen
        status={boot.license}
        onChanged={licenseChanged}
        onReadOnly={
          boot.initialized && boot.license.canRead ? () => setReadOnlyAcknowledged(true) : undefined
        }
      />
    );
  }
  if (!session || !data)
    return (
      <>
        <Auth boot={boot} accept={acceptSession} restore={() => setModal('restore')} />
        {modal === 'restore' && (
          <Dialog
            title="Restore an existing shop"
            subtitle="Recover records from a Karivo backup."
            onClose={() => setModal(null)}
          >
            <RestoreForm token={null} onRestored={restored} />
          </Dialog>
        )}
        {notice}
      </>
    );

  const props = {
    data,
    open: openModal,
    navigate: setRoute,
    viewLedger: (partyId: string) => {
      setLedgerPartyId(partyId);
      setRoute('ledger');
    },
  };
  const formProps = { data, token: session.token, complete };
  const selectedBill =
    modal && typeof modal === 'object' && 'billId' in modal
      ? data.bills.find((b) => b.id === modal.billId)
      : undefined;
  const headings: Record<string, [string, string]> = {
    sale: ['New sale', 'Enter metal details and record a customer sale.'],
    purchase: ['New purchase', 'Receive metal stock and record a supplier purchase.'],
    party: ['Add trading partner', 'One profile for a customer, a supplier, or both.'],
    type: ['Create item type', 'Add a form of gold or silver your shop trades.'],
    stock: ['Record opening stock', 'Bring your existing metal quantities into Karivo.'],
    payment: ['Record payment', 'Settle an outstanding bill.'],
    export: [
      'Export backup',
      'A portable copy for a pendrive or chosen folder.',
    ],
    restore: ['Restore a backup', 'Recover records from a Karivo .karivo backup.'],
    editParty: [
      'Edit customer / supplier',
      'Change the name, phone number, address or GST details.',
    ],
    localRestore: [
      'Restore local snapshot',
      'Replace current records with the selected on-disk snapshot.',
    ],
    bill: [selectedBill?.number ?? 'Bill details', 'Saved transaction and payment history.'],
  };
  const modalKey =
    typeof modal === 'string'
      ? modal
      : modal && 'paymentBillId' in modal
        ? 'payment'
        : modal && 'localBackupId' in modal
          ? 'localRestore'
          : modal && 'editPartyId' in modal
            ? 'editParty'
            : 'bill';
  const title = headings[modalKey];
  return (
    <>
      <div className="app-shell">
        <aside className="sidebar">
          <Brand />
          <div className="workspace-switch">
            <div className="shop-avatar">{data.shop.name.slice(0, 1)}</div>
            <div>
              <strong>{data.shop.name}</strong>
            </div>
            <ShieldCheck size={16} />
          </div>
          <div className="nav-caption">WORKSPACE</div>
          <nav aria-label="Main navigation">
            {routes.map((item) => (
              <div key={item.id}>
                {item.id === 'rates' && <div className="nav-caption settings-caption">MANAGE</div>}
                <button
                  className={`nav-item ${route === item.id ? 'active' : ''}`}
                  aria-current={route === item.id ? 'page' : undefined}
                  onClick={() => {
                    if (item.id === 'ledger') setLedgerPartyId('');
                    setRoute(item.id);
                    setSearch('');
                  }}
                >
                  <item.icon size={18} strokeWidth={1.7} />
                  <span>{item.label}</span>
                  {route === item.id && <span className="nav-active-dot" />}
                </button>
              </div>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <div className="local-status">
              <span className="live-dot" />
              <div>
                <strong>Stored on this computer</strong>
                <small>Offline trading available</small>
              </div>
            </div>
            <div className="owner-row">
              <div className="owner-avatar">{data.shop.owner.slice(0, 1).toUpperCase()}</div>
              <div>
                <strong>{data.shop.owner}</strong>
                <small>Shop owner</small>
              </div>
              <button
                className="icon-button"
                onClick={() => void logout()}
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut size={17} />
              </button>
            </div>
            <div className="version">
              KARIVO <span>v0.8.2</span>
            </div>
          </div>
        </aside>
        <div className="app-body">
          {!isDesktop && (
            <div className="preview-banner">
              <InfoCircle />
              <span>
                <strong>Browser preview</strong> · Sample data only. Changes reset on reload. Use
                the desktop app for real records and backups.
              </span>
            </div>
          )}
          <header className="topbar">
            <div className="breadcrumb">
              Workspace <span>/</span>
              <strong>{routes.find((r) => r.id === route)?.label}</strong>
            </div>
            <div className="topbar-right">
              <label className="global-search">
                <Search size={16} />
                <input
                  ref={searchRef}
                  placeholder="Name, mobile or bill no.…"
                  value={search}
                  aria-label="Search transactions"
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setRoute('transactions');
                  }}
                />
                <kbd>⌘ K</kbd>
              </label>
              <span className="topbar-divider" />
              <div className="topbar-date">{displayDate(businessDate())}</div>
            </div>
          </header>
          {isDesktop &&
            boot.license &&
            (!boot.license.canWrite || boot.license.daysRemaining <= 30) && (
              <div className="license-banner" role="status">
                <KeyRound size={16} />
                <span>
                  {boot.license.canWrite
                    ? `License expires ${licenseDate(boot.license.expiresAtUtc)}. Renew with a new file before expiry.`
                    : boot.license.message}
                </span>
                <button onClick={() => setRoute('license')}>License & renewal</button>
              </div>
            )}
          <DriveBackupReminder desktop={isDesktop} token={session.token} />
          {backupError && (
            <div className="backup-error" role="alert">
              <CloudOff size={17} />
              <span>Backup needs attention: {backupError}</span>
              <button onClick={() => setRoute('backups')}>View backups</button>
              <button aria-label="Dismiss backup alert" onClick={() => setBackupError('')}>
                <X size={15} />
              </button>
            </div>
          )}
          <main className="main-content" id="main-content">
            {route === 'overview' && <Overview {...props} />}
            {route === 'transactions' && (
              <Transactions {...props} search={search} onSearchChange={setSearch} />
            )}
            {route === 'ledger' && (
              <Ledger
                key={ledgerPartyId}
                data={data}
                open={openModal}
                initialPartyId={ledgerPartyId}
                print={async () => {
                  if (isDesktop) await api.printBill(session.token);
                  else window.print();
                }}
              />
            )}
            {route === 'parties' && <Parties {...props} />}
            {route === 'cashbook' && (
              <CashBook
                {...formProps}
                open={openModal}
                readOnly={isDesktop && !boot.license?.canWrite}
              />
            )}
            {route === 'stock' && <StockScreen {...props} />}
            {route === 'expenses' && (
              <Expenses {...formProps} readOnly={isDesktop && !boot.license?.canWrite} />
            )}
            {route === 'payments' && <Payments {...props} />}
            {route === 'rates' && <RateHistory {...props} />}
            {route === 'settings' && (
              <fieldset
                className="license-fieldset"
                disabled={isDesktop && !boot.license?.canWrite}
              >
                <ShopSettings {...formProps} />
              </fieldset>
            )}
            {route === 'license' &&
              (boot.license ? (
                <LicensePanel status={boot.license} onChanged={licenseChanged} />
              ) : (
                <section className="panel license-preview-note">
                  <h2>License & activation</h2>
                  <p>
                    Offline activation is available in the installed desktop app. This browser
                    preview uses sample data.
                  </p>
                </section>
              ))}
            {route === 'types' && (
              <Types
                {...props}
                toggle={(id) => {
                  void complete(
                    () => api.archiveType(session.token, id),
                    'Item availability updated.',
                  ).catch((cause) => setToast(String(cause)));
                }}
              />
            )}
            {route === 'backups' && (
              <Backups
                {...props}
                token={session.token}
                backup={() => void localBackup()}
                busy={backupBusy}
                desktop={isDesktop}
              />
            )}
            {route === 'offers' && <ProductOffers />}
          </main>
          <footer className="app-footer">
            <LicenseNotice />
          </footer>
        </div>
      </div>
      {modal && (
        <Dialog
          title={title[0]}
          subtitle={title[1]}
          onClose={() => setModal(null)}
          wide={modal === 'sale' || modal === 'purchase' || !!selectedBill}
        >
          {(modal === 'sale' || modal === 'purchase') && <BillForm {...formProps} kind={modal} />}
          {modal === 'party' && <PartyForm {...formProps} />}
          {typeof modal === 'object' && 'editPartyId' in modal && (
            <PartyEditor
              {...formProps}
              party={data.parties.find((p) => p.id === modal.editPartyId)}
            />
          )}
          {modal === 'type' && <TypeForm {...formProps} />}
          {modal === 'stock' && <StockForm {...formProps} />}
          {(modal === 'payment' || (typeof modal === 'object' && 'paymentBillId' in modal)) && (
            <PaymentForm
              {...formProps}
              initialBill={
                typeof modal === 'object' && 'paymentBillId' in modal ? modal.paymentBillId : ''
              }
            />
          )}
          {modal === 'export' && <ExportForm {...formProps} />}
          {modal === 'restore' && <RestoreForm token={session.token} onRestored={restored} />}
          {typeof modal === 'object' && 'localBackupId' in modal && (
            <RestoreForm
              token={session.token}
              localBackupId={modal.localBackupId}
              onRestored={restored}
            />
          )}
          {selectedBill && <BillView {...formProps} bill={selectedBill} open={openModal} />}
        </Dialog>
      )}
      {selectedBill &&
        createPortal(
          <div id="print-root">
            <BillPrint bill={selectedBill} data={data} />
          </div>,
          document.body,
        )}
      {notice}
    </>
  );
}

function InfoCircle() {
  return <span className="preview-dot">i</span>;
}

function Auth({
  boot,
  accept,
  restore,
}: {
  boot: Boot;
  accept: (session: Session) => Promise<void>;
  restore: () => void;
}) {
  const [name, setName] = useState('');
  const [owner, setOwner] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [openingCash, setOpeningCash] = useState('');
  const [openingDate, setOpeningDate] = useState(businessDate());
  const form = useFormAction(async () => {
    if (!isDesktop) {
      await accept(await api.login('', ''));
      return;
    }
    if (!boot.initialized && password !== repeat) throw new Error('Passwords do not match.');
    await accept(
      boot.initialized
        ? await api.login(owner, password)
        : await api.setup(name, owner, password, openingCash, openingDate),
    );
  });
  return (
    <div className="auth-shell">
      <aside className="auth-story">
        <Brand />
        <div className="auth-art">
          <div className="auth-orbit orbit-one" />
          <div className="auth-orbit orbit-two" />
          <img src="/karivo.svg" alt="" />
        </div>
        <div className="auth-copy">
          <div className="eyebrow">GOLD. SILVER. PEACE OF MIND.</div>
          <h1>
            The finer details.
            <br />
            All in balance.
          </h1>
          <p>
            A thoughtful workspace for your bullion business. From your first gram to your last
            entry of the day.
          </p>
        </div>
        <div className="auth-foot">
          <ShieldCheck size={16} />
          Local records. Offline trading.
        </div>
      </aside>
      <main className="auth-main">
        <div className="auth-form-wrap">
          <span className="auth-pill">
            <span className="live-dot" />
            WELCOME TO KARIVO
          </span>
          <h1>{boot.initialized ? 'Welcome back.' : 'Make yourself at home.'}</h1>
          <p>
            {boot.initialized
              ? `Sign in to ${boot.shopName ?? 'your shop'} to begin your day.`
              : 'Set up your shop and start keeping every gram in balance.'}
          </p>
          <form onSubmit={form.submit}>
            {form.error && <Alert>{form.error}</Alert>}
            {isDesktop ? (
              <>
                {!boot.initialized && (
                  <Field label="Shop name">
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={100}
                      placeholder="Your shop name"
                      required
                      autoComplete="organization"
                    />
                  </Field>
                )}
                {!boot.initialized && (
                  <>
                    <Field
                      label="Opening cash (₹)"
                      hint="Physical cash in hand at the start of this date. Enter 0 if none."
                    >
                      <input
                        inputMode="decimal"
                        value={openingCash}
                        onChange={(e) => setOpeningCash(e.target.value)}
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
                  </>
                )}
                <Field label="Username">
                  <input
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                    maxLength={60}
                    placeholder="Your username"
                    required
                    autoComplete="username"
                  />
                </Field>
                <Field
                  label="Password"
                  hint={
                    !boot.initialized
                      ? 'At least 8 characters. Keep this password safe.'
                      : undefined
                  }
                >
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    minLength={boot.initialized ? undefined : 8}
                    maxLength={256}
                    required
                    autoComplete={boot.initialized ? 'current-password' : 'new-password'}
                  />
                </Field>
                {!boot.initialized && (
                  <Field label="Confirm password">
                    <input
                      type="password"
                      value={repeat}
                      onChange={(e) => setRepeat(e.target.value)}
                      maxLength={256}
                      required
                      autoComplete="new-password"
                    />
                  </Field>
                )}
              </>
            ) : (
              <div className="info-note">
                <InfoCircle />
                <p>
                  This browser workspace contains sample records. Open the desktop application to
                  set up a real shop.
                </p>
              </div>
            )}
            <Submit busy={form.busy}>
              {!isDesktop
                ? 'Open sample workspace'
                : boot.initialized
                  ? 'Sign in to workspace'
                  : 'Set up shop'}
            </Submit>
          </form>
          {!boot.initialized && isDesktop && (
            <button className="text-button restore-login" onClick={restore}>
              Have a backup? Restore your shop <ArrowRight size={15} />
            </button>
          )}
          <div className="auth-privacy">
            <Database size={16} />
            <p>
              Your working records are saved on this computer.
              <br />A Google account is only needed for optional Drive backups.
            </p>
          </div>
        </div>
        <div className="auth-bottom">
          KARIVO <span>Gold & silver, thoughtfully managed.</span>
          <LicenseNotice />
        </div>
      </main>
    </div>
  );
}
