import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Cloud } from 'lucide-react';
type Status = {
  connected: boolean;
  lastSuccess: string | null;
  needsReminder: boolean;
  message: string;
};
function useDrive(desktop: boolean, token: string) {
  const [status, setStatus] = useState<Status | null>(null);
  const refresh = async () => {
    if (desktop) setStatus(await invoke<Status>('drive_status', { token }));
  };
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    const check = () => {
      void invoke<Status>('drive_status', { token })
        .then((s) => {
          if (active) setStatus(s);
        })
        .catch(() => {});
    };
    check();
    const timer = setInterval(check, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [desktop, token]);
  return { status, refresh };
}
export function DriveBackupReminder({ desktop, token }: { desktop: boolean; token: string }) {
  const { status } = useDrive(desktop, token);
  return status?.needsReminder ? (
    <div className="backup-error" role="alert">
      No successful Google Drive backup for seven days. Connect this computer to the internet. Open
      Backups &amp; recovery to retry or reconnect Drive.
    </div>
  ) : null;
}
export function DriveBackupCard({ desktop, token }: { desktop: boolean; token: string }) {
  const { status, refresh } = useDrive(desktop, token);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [passphrase, setPassphrase] = useState('');
  async function call(command: string) {
    if (busy || !desktop) return;
    setBusy(true);
    setError('');
    const recovery = passphrase;
    setPassphrase('');
    try {
      await invoke(command, {
        token,
        ...(command === 'connect_drive' ? { passphrase: recovery } : {}),
      });
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      await refresh().catch(() => {});
    }
  }
  return (
    <section className="panel backup-option">
      <div className="backup-icon">
        <Cloud size={23} />
      </div>
      <span className="badge success">Your Google account</span>
      <h2>Google Drive</h2>
      <p>
        Encrypted daily backups while Karivo and this computer are running. Keep the latest two
        backup days. A failed upload keeps the most recent existing recovery copy.
      </p>
      <p role="status">
        {busy
          ? 'Connecting or backing up… Complete Google sign-in in your browser.'
          : (status?.message ?? 'Connect Drive in the desktop app.')}
      </p>
      {status?.lastSuccess && (
        <small>Last verified backup: {new Date(status.lastSuccess).toLocaleString()}</small>
      )}
      {error && <p role="alert">{error}</p>}
      {!status?.connected ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void call('connect_drive');
          }}
        >
          <label>
            Backup recovery passphrase
            <input
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={256}
              required
              value={passphrase}
              disabled={busy || !desktop}
              onChange={(e) => setPassphrase(e.target.value)}
            />
          </label>
          <button className="button primary" disabled={busy || !desktop}>
            Connect Google Drive
          </button>
        </form>
      ) : (
        <div className="actions">
          <button
            className="button primary"
            disabled={busy}
            onClick={() => void call('backup_to_drive')}
          >
            Back up now
          </button>
          <button className="button" disabled={busy} onClick={() => void call('disconnect_drive')}>
            Disconnect
          </button>
        </div>
      )}
      <small>
        Keep the recovery passphrase safe. Download a .karivo file from Karivo Backups in your
        Drive, then use Restore a backup. Disconnecting keeps existing backups.
      </small>
    </section>
  );
}
