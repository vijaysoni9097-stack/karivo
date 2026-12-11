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
  const [status, setStatus] = useState<Status | null>(null), [error, setError] = useState('');
  const refresh = async () => {
    if (!desktop) return;
    try {
      setStatus(await invoke<Status>('drive_status', { token }));
      setError('');
    } catch (cause) {
      setError(String(cause instanceof Error ? cause.message : cause));
    }
  };
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    const check = () => {
      void invoke<Status>('drive_status', { token })
        .then((s) => {
          if (active) {
            setStatus(s);
            setError('');
          }
        })
        .catch((cause) => {
          if (active) setError(String(cause instanceof Error ? cause.message : cause));
        });
    };
    check();
    const timer = setInterval(check, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [desktop, token]);
  return { status, refresh, statusError: error };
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
  const { status, refresh, statusError } = useDrive(desktop, token);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function call(command: string) {
    if (busy || !desktop) return;
    setBusy(true);
    setError('');
    try {
      await invoke(command, { token });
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
        Daily backups while Karivo and this computer are running. Backups rely on your Google
        account's Drive access controls and encryption at rest. Keep the latest two backup days.
      </p>
      <p role="status">
        {busy
          ? 'Connecting or backing up… Complete Google sign-in in your browser.'
          : (status?.message ?? 'Connect Drive in the desktop app.')}
      </p>
      {status?.lastSuccess && (
        <small>Last verified backup: {new Date(status.lastSuccess).toLocaleString()}</small>
      )}
      {(error || statusError) && <p role="alert">{error || statusError}</p>}
      {!status?.connected ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void call('connect_drive');
          }}
        >
          <button
            className="button primary"
            disabled={
              busy ||
              !desktop ||
              status?.message.startsWith('Google Drive is not configured') === true
            }
          >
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
        Anyone with access to your Google Drive backup can read its records. Download a .karivo
        file from Karivo Backups in your Drive and restore it in Karivo. USB / chosen-folder
        backups are also unencrypted. Disconnecting keeps existing Drive backups.
      </small>
    </section>
  );
}
