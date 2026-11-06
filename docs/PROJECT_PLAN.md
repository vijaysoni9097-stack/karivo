# Karivo: product and implementation plan

Status: implementation started, 4 November 2026. This document remains the target product plan. See [README](../README.md) for the current build's implemented features, run instructions, and remaining work.

The first implementation includes Tauri/React, a native SQLite service, local owner setup/login, rates, types, parties, sales/purchases, payments, stock, cancellation, bill printing, hourly local snapshots, and portable encrypted export/restore. Google Drive integration is not yet implemented. Local snapshots are currently unencrypted; portable exports are encrypted. Windows verification, final accounting/reporting requirements, and production release preparation remain outstanding.

The user subsequently confirmed customer name/phone/address, separate genuine GST bills and temporary receipts, and that temporary bills **also post to accounts**. The temporary format includes Badla as a percentage added to fine weight, old cash/metal balances, and Jama metal settlement. Version 0.2 implements those workflows, opening cash/fine balances, GST profiles, tax splits, and separate print layouts. [Billing details](BILLING.md) describe the current behavior and limits; they supersede the earlier statements below that metal settlement, opening balances, and taxes were unspecified.

Version 0.3 adds the user's requested **completely offline licensing**: export a target-computer activation request, issue a signed one-year file with the owner's Python tool, and import it from a pendrive. Licenses are bound to the installation, have fixed signed dates, and are consumed once in a separate activation store outside business backups. Expiry blocks business changes while preserving read-only viewing/printing/export. No activation server or Cloudflare service is used. [Licensing details](LICENSING.md) describe the workflow and offline enforcement limits.

The combined ledger follows the supplied video's party-summary layout, with date selection, Naam/debit and Jama/credit period movements, closing fine-metal/cash balances, zero-balance filtering, detail drill-down, and balance/detail printing. Overview also supports a selected date range. [Report details](REPORTS.md) explain date cutoffs and balance signs.

## 1. Confirmed requirements

Karivo is an installed desktop application for Windows and macOS. It should feel like a modern website and remain usable without an internet connection.

Each shop uses one computer with its own local records. Windows and Mac support means installing on either platform; live sharing between computers is outside this version.

The user confirmed:

- Local login before entering the application.
- Gold and silver, each with user-created item types, such as Batiya and Bread.
- Entered weight and percentage/tunch determine fine weight.
- A daily price per gram for each metal determines transaction value using **fine weight**.
- Customer/supplier balances, payments, stock tracking, and printable bills in the first version.
- Hourly automatic Google Drive backups and manual USB/pendrive backups.
- Restoring backed-up records after data loss or failure.

## 2. Proposed technology

| Layer               | Proposal                                                    | Purpose                                                                                          |
| ------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Desktop application | Tauri 2                                                     | Package a web interface as a Windows/macOS desktop app                                           |
| Interface           | React + TypeScript                                          | Forms, tables, navigation, and live calculation previews                                         |
| Local services      | Rust through Tauri commands                                 | Validate and save transactions, calculate authoritative totals, print/export, and manage backups |
| Working database    | SQLite in the operating system's application-data directory | Store records locally without a separate database server                                         |
| Cloud backup        | Google Drive API after the owner connects an account        | Store encrypted backup files with upload/retry status                                            |
| Manual backup       | Native file picker                                          | Export a portable backup to a USB drive or other chosen folder                                   |

Bundle interface assets locally. Core login, rates, entries, balances, stock, and printing must work offline. Internet is needed to connect Google Drive and upload/download cloud backups.

Tauri uses web technology inside native application windows and supports Windows and macOS. See [Tauri architecture](https://v2.tauri.app/concept/architecture/).

## 3. Application screens and workflow

1. **First-run setup:** shop identity, currency, shop timezone, owner account, and backup recovery setup. INR is a proposed default, not a confirmed currency requirement.
2. **Login:** authenticate against a local account. Keep Google Drive account authorization separate from app login.
3. **Dashboard:** today's gold/silver rates, sale/purchase totals, stock summary, outstanding balances, and last successful local/cloud backups.
4. **Daily rates:** enter a rate for gold and silver, independently. Rates represent one gram of 100% fine metal.
5. **Item types:** create/edit types under the selected metal; archive types already used in transactions instead of deleting their history.
6. **Customers and suppliers:** names, optional contact details, transaction history, payments, and outstanding balances. A party can be both a customer and supplier.
7. **New sale/purchase:** choose party, date, metal and item type; enter weight and tunch; show fine weight, applied daily rate, and value immediately. Support multiple lines per bill.
8. **Payments:** record money received or paid, with date, mode, reference, and allocation. Show paid and outstanding amounts on bills.
9. **Stock:** opening quantities, purchase receipts, sale issues, documented adjustments, and reversals. Track entered and fine grams by metal and item type.
10. **Bills and reports:** print/reprint bills and review sales, purchases, stock movement, and party ledgers by date.
11. **Backup and restore:** connect Drive, view backup history, retry failures, export to USB, and restore a selected backup.

Use a sidebar, clear tables, keyboard-friendly entry forms, and readable live totals. Show the rate and its date beside the calculation. Display offline status and overdue backups without blocking ordinary local entries.

## 4. Calculation and daily-rate rules

```text
fine_weight_g = entered_weight_g × purity_percent / 100
line_value = fine_weight_g × daily_rate_per_fine_gram
bill_total = sum(rounded line values)
```

| Entered weight | Tunch | Fine weight | Example rate | Metal value |
| -------------- | ----- | ----------- | ------------ | ----------- |
| 10 g           | 50%   | 5 g         | ₹6,000/g     | ₹30,000.00  |
| 10 g           | 91.6% | 9.16 g      | ₹6,000/g     | ₹54,960.00  |
| 20 g           | 80%   | 16 g        | ₹100/g       | ₹1,600.00   |

These rates are illustrative, not market prices. The listed total is the metal value before any separately agreed taxes, fees, discounts, or adjustments.

Proposed implementation rules:

- Entered weight must be positive; purity must be greater than 0 and at most 100. Handle stock corrections through a separate adjustment workflow.
- Enter weight in grams, initially to 3 decimal places, and purity to 3 decimal places. Confirm these limits against the shop's weighing and assay practices before finalizing the forms.
- Retain fine weight to 8 decimal places, sufficient to represent the exact result for those input scales. Do not round it to the display precision before calculating value.
- Use fixed-point or decimal arithmetic, including in the backend. Do not use ordinary binary floating-point arithmetic as the financial source of truth.
- Proposed money policy: round each line value half-up to the currency's minor unit, then sum the rounded lines. INR examples use two decimal places. Confirm the shop's required rounding policy before release.
- Store original weight, purity, applied rate, fine weight, rounded value, currency, and calculation version on each posted line.
- Require a rate for the transaction's metal and business date before posting. Never silently reuse yesterday's rate.
- Start with one shared daily rate per metal for both sales and purchases, matching the stated requirement. Separate buying/selling rates and per-entry overrides are future decisions.
- Correcting a daily rate affects subsequent entries only. Already posted bills retain their original applied rates and values.
- Calculate previews immediately in the interface, then validate and recompute in the local service before committing.

## 5. Stock, payments, and balances

Purchases increase stock and create an amount payable to the supplier. Sales reduce stock and create an amount receivable from the customer. Payments settle money balances and do not independently move stock.

Keep receivables and payables distinguishable when the same party buys and sells; do not silently offset them. Record opening stock and opening party balances explicitly, with an audit entry.

An example purchase of 10 g at 50% adds 10 entered grams and 5 fine grams to its metal/type stock. A subsequent sale of 4 g at 50% leaves 6 entered grams and 3 fine grams. This example assumes that the sale is fulfilled from compatible stock; stock allocation rules must prevent selling unavailable purity/quantity combinations.

Proposed stock design: keep purchase/opening lots with entered weight and fine content, allocate sales to compatible lots, and retain those allocations for reversal. Block unavailable stock by default. Melting, refining, purity conversion, and trading metal balances require explicit workflows if the shop needs them.

Each posted bill, its stock movements, any immediate payment, and ledger entries must commit in one database transaction. A failed save must leave none of them partially posted. Prevent duplicate posting from repeated clicks or retries.

Posted entries should be corrected with a documented cancellation/reversal and replacement, preserving history and original bill numbers. Drafts may be edited normally. Payment corrections also need reversals. Never let an ordinary deletion erase stock or balance history.

Temporary bills now also track fine-gram receivables/payables and Jama physical-metal settlement, as confirmed by the user. Keep those balances separate from money, from each other metal, and from physical inventory. Badla adjusts the fine-metal account without creating stock. Metal loans, melting, and refining remain unspecified. Genuine GST bills use monetary settlement in the current implementation.

## 6. Local storage and access

Proposed record groups:

| Records                                | Main information                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------ |
| Shop settings and users                | Shop identity, timezone, currency, password hashes, permissions                      |
| Metals and item types                  | Gold/silver and each metal's configurable forms                                      |
| Daily rates and rate revisions         | Metal, business date, price, author, and change history                              |
| Parties and opening balances           | Customer/supplier information and initial money balances                             |
| Bills and bill lines                   | Sale/purchase, original calculation inputs, applied rates, posted values, and status |
| Payments and allocations               | Receipts/disbursements and the balances they settle                                  |
| Stock lots, allocations, and movements | Opening/purchase lots, sale allocation, adjustments, and reversals                   |
| Ledger and audit entries               | Monetary movements and traceable business changes                                    |
| Backup jobs                            | Snapshot identity, creation time, upload state, verification result, and errors      |

Use foreign keys, database migrations, unique bill numbers, a single active application instance, and atomic writes. Proposed SQLite configuration is WAL with `synchronous=FULL`; verify durability settings and recovery on both target platforms. SQLite documents [atomic transactions](https://www.sqlite.org/atomiccommit.html) and [WAL durability behavior](https://www.sqlite.org/wal.html).

Hash local account passwords with a maintained password-hashing implementation. Store Google authorization tokens in the operating system credential store. A login password alone does not encrypt the local database; device disk encryption or database encryption is a separate deployment decision.

## 7. Backup and restore design

### Saving versus backing up

Commit every posted change immediately to the local database. A normal app crash should allow SQLite to recover committed work when the app restarts; unsaved form edits may be lost. Disk failure, accidental data removal, and unrecoverable corruption require a separate backup.

The active database stays local. Google Drive contains copies of its contents inside encrypted backup archives. This is cloud backup, not live database hosting or multi-computer synchronization.

### Automatic backups

1. Create an hourly local snapshot while the app is running and the computer is awake. Check for an overdue backup at startup and after waking.
2. Use SQLite's Online Backup API to snapshot the live database consistently; do not copy only an open `.db` file. See [SQLite backup documentation](https://sqlite.org/backup.html).
3. Validate the snapshot and its relationships, then package it with required attachments, shop identity, format/schema versions, timestamp, and checksums.
4. Encrypt the archive with authenticated encryption using an established library. Provide an owner-held recovery secret that works on a replacement computer; relying only on a key in the original computer's credential store would prevent disaster recovery.
5. Finalize local archives atomically, then upload completed archives to Google Drive. Keep local snapshot success separate from cloud upload success.
6. Retry offline/interrupted uploads without blocking sales or purchases. Verify the completed remote object's identity, length, and available checksum before recording cloud success. Keep failed jobs visible.

Proposed Drive storage is an app-created folder with `drive.file` authorization, limiting access to app-related files. Validate account reconnection and discovery of existing backups on a fresh installation before release. Google's [scope guide](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) explains this permission. A hidden [appDataFolder](https://developers.google.com/workspace/drive/api/guides/appdata) is an alternative, but users cannot browse it in Drive's interface.

Proposed retention is 48 hourly, 30 daily, and 12 monthly successful backups, subject to available space and owner preference. Prune only after a new verified backup exists; preserve required queued snapshots and the last verified copy. Report full disk, Drive quota, and expired authorization clearly.

Hourly off-device protection depends on the computer being awake, the application running, and uploads succeeding. Work since the last successful off-device snapshot remains exposed to total computer loss; an offline period can make that interval longer than an hour. Scheduling while the app is closed would require an additional background service or operating system task.

### Manual USB backup

Provide **Back up now → Choose destination**. Generate the same validated, encrypted portable archive, write a temporary file on the destination, verify it, and finalize it. Report success only after completion; handle a full or disconnected USB drive as failure. Choose the destination through the operating system picker rather than assuming a fixed drive letter or mount path.

### Restore

Make restore available from first-run/login recovery as well as the owner's settings. Support selecting a local/USB archive or downloading one from the connected Drive account.

1. Read metadata and display shop identity, backup date, and application/schema compatibility.
2. Obtain the recovery secret, authenticate/decrypt the archive, and verify checksums, SQLite integrity, and foreign keys in a temporary location.
3. Reject damaged or unsupported archives without changing current records.
4. Show what will be replaced and require explicit restore confirmation. Restoring an old backup replaces newer records; it is not a merge.
5. Preserve a recovery copy of the current database where possible, close database connections, and replace safely with a recoverable rollback procedure.
6. Open the restored database and verify bill, stock, payment, and ledger consistency before allowing new entries.

Exercise recovery on a different machine and between Windows/macOS. Backups must not depend on the original installation's absolute paths or secret storage.

## 8. Proposed delivery phases

1. **Desktop foundation:** Tauri/React setup, local database migrations, first-run setup, local login, metal/item management, and daily rates.
2. **Trading and accounts:** parties, sale/purchase bills, decimal calculation, opening balances, payments, lot allocation, stock movements, audit/reversals, and printable bills.
3. **Recovery:** verified local snapshots, encrypted portable USB export, restore on a clean installation, Google Drive connection, uploads/retries, retention, and status display.
4. **Release verification:** end-to-end business flows, crash/recovery checks, printing on both systems, signed platform installers, and update/migration checks that preserve existing data.

All phases are needed for the confirmed first release. Phase 1 alone is not a complete deliverable.

## 9. Acceptance checks for implementation

- The 10 g / 50% example produces exactly 5 g fine and ₹30,000.00 at ₹6,000 per fine gram.
- Decimal edge cases follow the agreed rounding policy and match preview, stored values, reports, and printouts.
- Missing rates, invalid weights/purity, duplicate saves, and unavailable stock are handled explicitly.
- Changing a daily rate leaves previous bills unchanged.
- Purchases, sales, partial payments, opening balances, cancellations, and reversals produce reconciled stock and party ledgers.
- Terminating the app during posting leaves either the entire transaction or none of it, with no orphan stock/payment records.
- Reopening after a crash retains committed entries; ordinary local use works without internet.
- An interrupted snapshot/upload or missing USB never replaces the last verified backup with an incomplete file.
- A fresh installation can restore from USB and Drive using the owner's recovery secret; wrong secrets and corrupt archives leave current data unchanged.
- Backup/restore preserves users, types, rates, bills, payments, stock, audit history, and required attachments across Windows/macOS.
- Failed restores roll back safely; schema upgrades preserve data and have a pre-upgrade recovery copy.
- Printed/reprinted bills match their stored historical values on both operating systems.

## 10. Business details to settle during design

These do not change the agreed local desktop architecture:

- Final currency, weight/purity precision, and monetary rounding policy.
- Bill format, language, printer/page sizes, taxes, and additional charges. Do not label a basic printout as a compliant tax invoice without confirming applicable requirements.
- Exact stock allocation rules, returns, and whether melting/refining or physical-metal settlement is required.
- Whether buying and selling ever use different rates, and whether an authorized rate override is needed.
- Owner/staff permissions, local account recovery, and who may reverse entries or restore data.
- Backup retention, recovery-secret custody, and whether the app must back up while closed.
