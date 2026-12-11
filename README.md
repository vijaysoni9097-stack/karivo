# Karivo

An offline desktop application for buying and selling gold and silver, with a website-style interface. Built with **Tauri 2, React, TypeScript, Rust, and SQLite**.

**Status: v0.8.0 development build.** Local trading, customer details, temporary receipts, genuine GST bills, online/USB license activation, and Google Drive backup are implemented. Google Drive requires OAuth client credentials in the desktop build; production release preparation remains outstanding.

## Confirmed scope

- One computer per shop, with a local database and local login.
- User-defined gold and silver item types, such as Batiya and Bread.
- Weight and tunch/purity entry, with automatic fine-weight calculation.
- Enter the agreed rate per fine gram directly on each sale/purchase.
- Sales, purchases, customer/supplier balances, payments, stock, and printable bills.
- One-time opening cash and a daily cash book showing cash received, cash paid, and closing cash.
- Shop expenses with suggested/custom categories, date filtering, and automatic cash-book deductions for expenses paid in cash.
- Automatic local backups every 3 hours, daily Google Drive backups, and manual backup to a USB drive.
- Restore from a backup after data loss or computer replacement.

Example: **10 g × 50% purity = 5 g fine**. At an entered rate of **₹6,000 per fine gram**, the metal value is **₹30,000**.

## Run the app

Requirements: Node.js 20.12 or newer, npm, a current stable Rust toolchain, and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/). On macOS, install Xcode Command Line Tools. On Windows, install the C++ build tools and WebView2 prerequisites described by Tauri.

```sh
npm ci
npm run desktop
```

The first desktop launch requires offline license activation. Export the computer's activation request to a pendrive, create its matching one-year license with the owner's Python tool, then import the license from USB. See [offline licensing](docs/LICENSING.md) for the complete owner/customer workflow. Existing installations also require activation when upgrading to this version.

After activation, set up your shop and owner account or sign in to your existing shop, add customers/suppliers, then post a purchase or record opening stock before selling. Enter the agreed metal rate directly on each bill; the daily/reference-rate controls have been removed.

To explore the interface in a browser:

```sh
npm run dev
```

Open **http://127.0.0.1:1420**. Browser preview uses clearly marked, in-memory sample data. It does not access SQLite or retain changes after reload, and backup controls are unavailable there. Sample prices are illustrative.

Stop the standalone browser server before running `npm run desktop`; the desktop command starts its own development server on the same port.

## Implemented

- Fully offline, installation-bound one-year licenses, activation requests, USB import, renewal, duplicate-import rejection, and read-only access after expiry.
- First-time website registration and online activation, followed by shop setup and business settings.
- First-run setup, local owner login with Argon2 password hashing, and sign-out.
- Opening cash during first-run setup, plus a date-selectable Cash book with daily opening/closing cash, actual cash receipts/payments, running balances, and carry-forward. Existing shops enter opening cash once from Cash book. See [cash book](docs/CASH_BOOK.md).
- Expenses for AC, Fan, Rent, Salaries, Tea, Snacks and custom categories, with amount, date, mode, payee, notes, filtered totals, audited cancellation, and cash-book integration. See [expenses](docs/EXPENSES.md).
- Dashboard, historical invoice rates, configurable/archivable item types, and editable customer/supplier name, phone, address, GST details, and opening balances.
- Add a shared customer/supplier by name and mobile directly inside a sale or purchase; save and select it without losing the bill draft. Larger interface text improves readability across forms, tables, and navigation.
- Multi-line sales/purchases with directly entered rates, exact fine-weight pricing and historical rate snapshots. Gold/silver rate history includes source/date filters, original bill links and a rate-versus-date line chart. See [rate history](docs/RATE_HISTORY.md).
- Atomic bill posting, matching-purity FIFO stock allocation, and opening stock.
- Expandable stock source invoices with bill links, receipt party/date, supplier GST invoice references and original/remaining quantities. Purchases, Jama receipts and opening stock remain distinguishable. See [stock invoice sources](docs/STOCK.md).
- Separate receivable/payable balances, immediate and subsequent partial payments, and party bill ledgers.
- Date selection on Overview and a combined party ledger with Naam/Jama movements, separate gold/silver/cash columns, carried balances, party/area search, and balance/detail printing. See [reports](docs/REPORTS.md).
- Separate temporary and genuine GST bill types and financial-year numbering series. New temporary bills default to automatic fine-weight cash pricing, with gold-purchase Badla added for the customer’s benefit and Jama deducted at the bill date’s rate; metal-account settlement remains available.
- Posted temporary receipts with Badla, old cash/fine balances, Jama metal, final BAKI, and an 80 mm print layout based on the supplied reference.
- Genuine GST bills with customer/supplier snapshots, HSN, place of supply, taxable values, CGST/SGST or IGST, and A4 printing.
- Temporary/legacy cancellation with stock/payment/Jama reversal; consumed stock dependencies must be reversed first. Issued GST bills require the pending credit/debit-note workflow.
- Local SQLite snapshots every 3 hours while the app is running, with rolling 48-hour (2-day) retention and recovery from backup history.
- Encrypted portable `.karivo` exports to a chosen folder/USB drive, plus validated restore on an existing or fresh installation.
- A safety snapshot before restoration, explicit replacement confirmation, and sign-in after restore.
- Google Drive OAuth, daily backups, and direct restore for every backup type.

## Data and backups

The desktop app stores `karivo.sqlite3` in the operating system's application-data folder for `com.karivo.desktop`; snapshots are in its `backups` subfolder. On macOS this is normally `~/Library/Application Support/com.karivo.desktop`; on Windows use the application-data location resolved by Tauri for the current user. Avoid copying the active database alone while it is open: SQLite WAL records may be in separate files.

All Karivo backups are **unencrypted SQLite copies**. Anyone who can access a backup file can read its records; keep backup files on a private, secure drive. Local snapshots cannot protect against loss of the computer. Portable exports support databases up to 256 MB and refuse to overwrite an existing filename.

Use **Backups & recovery → Export backup** to save a portable file. Use **Restore snapshot** in backup history for an existing local snapshot, or **Restore a backup** for a portable file. Fresh installations offer **Have a backup? Restore your shop** before setup. Restore replaces records rather than merging them and requires typing `RESTORE`.

Google Drive backups run only in desktop builds configured with `KARIVO_GOOGLE_CLIENT_ID` and `KARIVO_GOOGLE_CLIENT_SECRET`, or with `google-drive-client.json` in the app's `google-drive` data folder. Anyone who can access a Drive or portable backup can read its records. Automatic local snapshots run on startup/within a minute after setup and when the last successful local snapshot is at least 3 hours old; they do not run when the app is closed or the computer is asleep.

## Development checks and builds

```sh
npm test
npm run build
npm run test:native
python3 -m unittest discover -s tools -p 'test_*.py' -v
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

To build platform installers on the corresponding operating system:

```sh
npm run desktop:build
```

For a local unsigned macOS development bundle:

```sh
npm run desktop:build -- --debug --bundles app
```

The bundle is created under `src-tauri/target/debug/bundle/macos/Karivo.app`. Signing/notarization and Windows installer verification are separate release steps.

For normal macOS use, install a standalone copy at `/Applications/Karivo.app`; a Desktop shortcut to the project build folder does not install the app in Applications. The current local installation is v0.8.0 at that path, registered with macOS and indexed for app search. The Desktop shortcut points to the installed copy. Future updates must replace the installed copy after quitting Karivo; rebuilding the project bundle alone does not update Applications. Keep the bundle identifier and existing application-data folder to retain shop records and activation.

For isolated manual desktop testing, set `KARIVO_DATA_DIR` to a disposable directory before launching a **debug** build. Release builds ignore this override. Never point it at an unrelated directory: Karivo sets restrictive permissions on its data folder.

Source layout:

- `src/components`: application screens, forms, dialogs, and bill printing.
- `src/lib`: native API adapter, decimal calculation previews, and browser-only sample workspace.
- `src-tauri/src`: authenticated native commands, SQLite service, schema, fixed-point calculations, and backup encryption/recovery.
- `src-tauri/tests`: persistent data, stock/accounting, idempotency, and recovery integration tests.

## Remaining before shop deployment

- Google OAuth registration, secure token storage, Drive upload/retry/verification, and cloud retention.
- Windows build and native UI/printing tests, physical USB failure tests, and signing/notarization.
- Standalone payment reversal, stock adjustments/returns, and more complete ledger/reporting workflows.
- Making/service charges, discounts, reverse charge, credit/debit notes, GST returns/e-invoice integration, permission roles, and account recovery.
- Recovery fault-injection tests, upgrade/migration recovery, and backup encryption/key management for unattended cloud uploads.

Current defaults are INR, Asia/Kolkata business dates, 3 decimal places for entered grams/tunch, and half-up rounding to paise. Fine weight retains 8 decimal places. Confirm these against the shop's practices before production use.

See [the product plan](docs/PROJECT_PLAN.md) for the agreed scope and intended final recovery design. The implementation status above describes what this build actually supports.

See [customer and billing workflows](docs/BILLING.md) for temporary receipt calculations, signed opening balances, genuine GST bills, and migration behavior. Complete **Shop & GST settings** before issuing GST sales.

See [offline licensing](docs/LICENSING.md) for USB activation, Python license issuance, renewal, installation identity, backup behavior, and the limits of entirely offline enforcement.
