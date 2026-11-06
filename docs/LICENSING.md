# Offline licensing and USB activation

Karivo uses a signed, **installation-bound one-year license**. Activation and renewal require no internet or server. The owner/issuer runs the Python tool; the customer app verifies the file locally with the bundled public key.

## Customer workflow

1. Install/open Karivo on the customer's Windows or Mac computer. The activation screen appears before local login/setup.
2. Insert a pendrive and select **Export activation request**. Choose a new filename on the pendrive. Alternatively, copy the displayed computer ID.
3. Give that request file or ID to the issuer. This first step is necessary because the offline license must be created for that installation.
4. The issuer creates a matching license and saves the generated `.karivo-license.json` file on the pendrive.
5. On the customer computer, choose **Import license file from USB** and select that file. Successful activation is saved locally; the pendrive can then be removed.
6. Set up or sign in to the shop as usual. Activation does not replace the shop's owner username/password.

The app does not scan all USB drives or execute programs from them. The user selects the request destination or signed license through the native file picker.

## Issuer workflow

The repository tool is `tools/create_karivo_license.py`. It uses Python 3.9+ and OpenSSL on the **issuer** computer. Customer computers do not need either tool.

A companion Desktop launcher, `create_karivo_license.py`, opens the repository's tool. Its default repository path is `~/git/karivo`; set `KARIVO_REPO` if the project moves. The existing `create_hisabpro_license.py` remains unchanged.

On the issuer's Mac, double-click **Create Karivo License.command** on the Desktop to open the generator in Terminal. The window stays open so you can read the result. Paste the target computer's `KARIVO-...` ID, or drag its exported activation request into the first prompt. Enter a customer name and press Return at the start-date and output prompts to create a one-year file on the Desktop. Copy that generated `.karivo-license.json` file to the pendrive.

There is no separate numeric activation code to type. The signed `.karivo-license.json` file is the activation key. **HisabPro's `license.json` and the exported activation request are not Karivo licenses.** The app now explains these wrong-file cases without consuming any license. Use **create_karivo_license.py**, not **create_hisabpro_license.py**, to issue Karivo files.

Interactive use:

```sh
python3 ~/Desktop/create_karivo_license.py
```

Paste a computer ID or provide the exported request path, then enter the customer/business name, start date, and output path on the pendrive.

Command-line use from the project:

```sh
python3 tools/create_karivo_license.py \
  --request "/Volumes/USB/Karivo-activation-request.json" \
  --customer "Customer Bullion" \
  --output "/Volumes/USB/Customer.karivo-license.json"
```

Use `--installation-id "KARIVO-..."` instead of `--request` when copying the ID manually. On Windows, substitute the pendrive's drive-letter path. The issuer may generate files on a Mac for Windows customers and vice versa.

By default, the tool uses the existing protected HisabPro issuer key at `~/.config/hisabpro-license-signing/private.pem`. Override its location with `KARIVO_SIGNING_KEY` or `--key`. Karivo bundles **only its matching public key**. The tool checks that the private/public keys match before creating a file. HisabPro licenses have a different format and cannot activate Karivo.

Only copy the generated license to the customer. Keep the private key, the issuer tool, and issuer-computer access under the owner's control. The signing key has not been copied into this repository, the app, or a USB export.

Existing output files are never overwritten. Choose a new filename for each issued license.

## Dates, expiry, and renewal

- Every license has a unique random license ID, customer name, target installation ID, issue timestamp, signed start timestamp, and signed expiry timestamp.
- Default validity starts when the issuer generates the file and ends **one calendar year later**, rather than one year after each import. Reinstalling or importing a file cannot extend its signed expiry.
- `--starts-at` accepts an ISO timestamp with a timezone, or `YYYY-MM-DD` interpreted as midnight UTC. Future-dated files can be generated in advance but cannot be imported before their start. The default is the current UTC time. February 29 anniversaries clamp to February 28 in the following non-leap year.
- The UI displays dates in Asia/Kolkata. Expiry is an exact, exclusive timestamp: at that instant new business changes stop.
- Generate a **new file with a new license ID** to renew. It must extend the current expiry. A consumed file cannot be imported again, including when it is renamed or copied to a different pendrive.
- The app shows a renewal notice in the last 30 days. After expiry, an existing owner may sign in read-only to view, print, and export backups. Creating/changing records and restoring over the current database require a current license.
- A persistent local clock record detects substantial backward clock changes. Correct the date/time; a fresh issuer-signed renewal may repair the stored clock record. Reusing an already consumed file cannot reset it.

## Installation identity, backups, and limits

The installation ID combines a hash of the operating system's machine identity with a random local installation nonce. A different computer or newly created installation store produces a different ID. The raw machine identity is neither shown in the UI nor written to activation requests, and nothing is uploaded.

Activation records and consumed license IDs are stored atomically in `licensing/activation.sqlite3`, separately from `karivo.sqlite3`. Normal shop snapshots and encrypted business exports contain no activation state. Restoring an old shop backup cannot reset consumption or expiry, and restoring shop data to a replacement computer requires a new license for that computer.

A normal reinstall that keeps the application-data folder retains activation. Deleting the licensing folder, reinstalling the OS, or replacing hardware/OS identity may require a new issuer file. Do not delete licensing state as routine troubleshooting.

Offline licensing prevents ordinary license-file copying between computers and repeated imports into the retained local state. It is **not a global one-time redemption registry**: a fully offline app cannot prove that an administrator has not restored or cloned an entire disk/VM, changed machine identifiers, or patched the executable. Absolute cross-computer redemption and trusted online time require a server. The signed fixed expiry still prevents a normal reimport from granting another year.

## Implementation and verification

- `src-tauri/src/licensing.rs`: RSA-PSS/SHA-256 verification (32-byte salt), installation identity, atomic consumption, validity and local clock checks.
- `src-tauri/src/desktop.rs`: native command boundary checks read/write license access. The underlying business library remains independently testable; new native commands must use the appropriate access gate.
- `src/components/Licensing.tsx`: activation, renewal, computer-ID export, expiry, and read-only UI.
- `src-tauri/licensing/public_key.pem`: public verification key; it must match the issuer's protected private key.
- License payloads are base64-encoded UTF-8 JSON inside a signed envelope. Signatures cover the exact decoded bytes, avoiding Python/Rust JSON formatting differences. Files are size-limited and validated before consumption; importing an invalid file does not replace a valid activation.

Run:

```sh
python3 -m unittest discover -s tools -p 'test_*.py' -v
npm test
npm run test:native
```

The native suite includes an actual Python-issued/OpenSSL-signed file verified by Rust using disposable test keys. Production signing keys are not used in tests.
