import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  CalendarDays,
  Download,
  HardDrive,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { LicenseStatus } from '../types';
import { api, isDesktop } from '../lib/api';
import { Alert, Brand, LicenseNotice } from './ui';

export function licenseDate(value: string | null): string {
  return value
    ? new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(value))
    : '—';
}

export function LicensePanel({
  status,
  onChanged,
  onReadOnly,
}: {
  status: LicenseStatus;
  onChanged: (status: LicenseStatus) => Promise<void>;
  onReadOnly?: () => void;
}) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function action(kind: 'import' | 'export' | 'refresh') {
    if (busy) return;
    setBusy(kind);
    setError('');
    setNotice('');
    try {
      if (kind === 'import') {
        const updated = await api.importLicense();
        if (updated) {
          await onChanged(updated);
          setNotice('License activated. You can remove the pendrive.');
        }
      } else if (kind === 'export') {
        if (await api.exportActivationRequest())
          setNotice(
            'Activation request saved. Take it to your license issuer to create this computer’s license.',
          );
      } else await onChanged(await api.licenseStatus());
    } catch (cause) {
      setError(String(cause instanceof Error ? cause.message : cause));
    } finally {
      setBusy('');
    }
  }
  const active = status.canWrite && status.state !== 'preview';
  return (
    <section className="panel license-panel">
      <div className="license-panel-heading">
        <div className={`license-symbol ${active ? 'activated' : ''}`}>
          {active ? <ShieldCheck size={27} /> : <KeyRound size={27} />}
        </div>
        <div>
          <span className="eyebrow">OFFLINE ACTIVATION · ONE COMPUTER</span>
          <h1>
            {active
              ? 'Karivo is licensed.'
              : status.canRead
                ? 'Renew your Karivo license.'
                : 'Activate your Karivo workspace.'}
          </h1>
          <p>{status.message}</p>
        </div>
      </div>
      {isDesktop && <OnlineActivation onChanged={onChanged} />}
      {error && <Alert>{error}</Alert>}
      {notice && (
        <div className="license-notice" role="status">
          <ShieldCheck size={17} />
          {notice}
        </div>
      )}
      {status.customerName && (
        <div className="license-summary">
          <div>
            <span>Licensed to</span>
            <strong>{status.customerName}</strong>
          </div>
          <div>
            <span>
              <CalendarDays size={13} /> Valid from
            </span>
            <strong>{licenseDate(status.validFromUtc)}</strong>
          </div>
          <div>
            <span>
              <CalendarDays size={13} /> Expires at
            </span>
            <strong>{licenseDate(status.expiresAtUtc)}</strong>
          </div>
          <div>
            <span>Status</span>
            <strong>
              {active
                ? `${status.daysRemaining} days remaining`
                : status.state === 'expired'
                  ? 'Expired · read-only'
                  : 'Date / license check required'}
            </strong>
          </div>
        </div>
      )}
      <div className="computer-id">
        <label htmlFor="license-computer-id">
          <HardDrive size={15} />
          This installation's computer ID
        </label>
        <textarea
          id="license-computer-id"
          rows={2}
          value={status.installationId}
          readOnly
          onFocus={(e) => e.currentTarget.select()}
        />
        <small>
          Each installation has its own ID. The license issuer uses this ID to create the matching
          file.
        </small>
      </div>
      <div className="license-steps">
        <div>
          <span>01</span>
          <p>
            <strong>Export a request</strong>Save the activation request to your pendrive, or copy
            the computer ID.
          </p>
        </div>
        <div>
          <span>02</span>
          <p>
            <strong>Get a signed license</strong>The issuer runs the Python tool for this ID and
            copies the generated license onto the pendrive.
          </p>
        </div>
        <div>
          <span>03</span>
          <p>
            <strong>Import & activate</strong>Insert the pendrive, choose the license file, and
            activate without internet.
          </p>
        </div>
      </div>
      <div className="license-actions">
        <button
          className="button"
          disabled={!!busy || !isDesktop}
          onClick={() => void action('export')}
        >
          {busy === 'export' ? <LoaderCircle className="spin" size={16} /> : <Download size={16} />}
          Export activation request
        </button>
        <button
          className="button primary"
          disabled={!!busy || !isDesktop}
          onClick={() => void action('import')}
        >
          {busy === 'import' ? <LoaderCircle className="spin" size={16} /> : <Upload size={16} />}
          Import {status.licenseId ? 'renewed ' : 'license '}file from USB
        </button>
        <button
          className="icon-button"
          aria-label="Refresh license status"
          disabled={!!busy || !isDesktop}
          onClick={() => void action('refresh')}
        >
          <RefreshCw size={17} className={busy === 'refresh' ? 'spin' : ''} />
        </button>
      </div>
      {onReadOnly && status.canRead && !status.canWrite && (
        <button className="text-button readonly-entry" onClick={onReadOnly}>
          <LockKeyhole size={15} />
          Open existing records in read-only mode
        </button>
      )}
      <p className="license-footnote">
        The activation key is a Karivo license file (.karivo-license.json). HisabPro license files
        cannot activate Karivo. No internet is needed. A license lasts one calendar year from its
        signed start date and can be imported once on its matching installation. Shop backups do not
        contain activation history.
      </p>
    </section>
  );
}

export function ActivationScreen(props: Parameters<typeof LicensePanel>[0]) {
  return (
    <main className="activation-screen">
      <header>
        <Brand />
        <span>
          <LockKeyhole size={14} />
          Offline activation
        </span>
      </header>
      <LicensePanel {...props} />
      <footer>
        Karivo · Gold & silver, thoughtfully managed.
        <LicenseNotice />
      </footer>
    </main>
  );
}

interface Online { registered:boolean;reference:string|null;licence:LicenseStatus }
function OnlineActivation({onChanged}:{onChanged:(s:LicenseStatus)=>Promise<void>}) {
  const [state,setState]=useState<Online|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[code,setCode]=useState('');
  useEffect(()=>{invoke<Online>('online_license_state').then(setState).catch(e=>setError(String(e)));},[]);
  async function call(action:string,args?:Record<string,unknown>){
    setBusy(true);
    setError('');
    try {
      const next = await invoke<Online>(action, args);
      setState(next);
      await onChanged(next.licence);
      if (action === 'activate_online' && !next.licence.canWrite) {
        setError(
          'The code was submitted, but this computer is not active yet. Use “Check approval / renewal” or contact Engineer Square.',
        );
      }
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }
  return <section className="panel" style={{margin:'20px 0',padding:24}}><h2>Website activation &amp; renewal</h2>
    <p>Register this computer with Engineer Square, then enter the five-digit code our team sends you.</p>
    {error&&<Alert>{error}</Alert>}
    {state&&!state.registered?<form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void call('register_online',{contact:{customerName:data.get('customerName'),email:data.get('email'),phone:data.get('phone'),businessName:data.get('businessName'),consent:data.get('consent')==='on'}});}}>
      <fieldset disabled={busy}><label>Your name<input name="customerName" required maxLength={160}/></label><label>Email<input name="email" required type="email" maxLength={200}/></label><label>Phone<input name="phone" type="tel" required maxLength={40}/></label><label>Business<input name="businessName" required maxLength={160}/></label>
      <label style={{display:'flex',gap:10,alignItems:'start',marginTop:16}}><input type="checkbox" name="consent" required/>I agree to register my contact details, computer name, hashed device ID, OS, app version, and last online IP with Engineer Square for activation and support.</label><button className="primary" type="submit">Register this computer</button></fieldset>
    </form>:state?<><p>Registered · {state.reference}. Contact info@engineersquare.in for an activation or renewal code.</p><form onSubmit={e=>{e.preventDefault();void call('activate_online',{code});}}><input aria-label="Five-digit activation or renewal code" placeholder="Five-digit code" inputMode="numeric" maxLength={5} pattern="[1-9][0-9]{4}" required value={code} onChange={e=>setCode(e.target.value)}/><button className="primary" disabled={busy}>Apply code</button></form><button disabled={busy} onClick={()=>void call('refresh_online')}>Check approval / renewal</button><p><small>You can also import the signed licence file below. Revocation is checked at startup and every 15 minutes while online. Existing data remains available for viewing and backups.</small></p></>:<p>Loading installation…</p>}
  </section>;
}
