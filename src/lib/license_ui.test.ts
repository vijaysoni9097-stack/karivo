import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivationScreen, licenseDate } from '../components/Licensing';
import type { LicenseStatus } from '../types';

const missing: LicenseStatus = {
  state: 'unactivated',
  installationId: `KARIVO-${'a'.repeat(64)}`,
  customerName: null,
  licenseId: null,
  validFromUtc: null,
  expiresAtUtc: null,
  daysRemaining: 0,
  canRead: false,
  canWrite: false,
  message: 'Import a signed license from your pendrive.',
};

it('shows the computer ID and offline USB request/import workflow before login', () => {
  const html = renderToStaticMarkup(
    createElement(ActivationScreen, { status: missing, onChanged: async () => {} }),
  );
  for (const text of [
    'Activate your Karivo workspace',
    'Export a request',
    'Get a signed license',
    'Import &amp; activate',
    'Export activation request',
    missing.installationId,
    'No internet is needed',
    '.karivo-license.json',
    'HisabPro license files',
  ])
    assert.ok(html.includes(text), `Missing activation-screen content: ${text}`);
  assert.ok(!html.includes('Open existing records in read-only mode'));
  assert.ok(!html.includes('PRIVATE KEY'));
});

it('shows renewal dates and read-only access for an expired license', () => {
  const expired: LicenseStatus = {
    ...missing,
    state: 'expired',
    customerName: 'Customer Bullion',
    licenseId: 'test-license',
    validFromUtc: '2026-11-04T12:00:00Z',
    expiresAtUtc: '2027-11-04T12:00:00Z',
    canRead: true,
    message: 'License expired. Renew to add entries.',
  };
  const html = renderToStaticMarkup(
    createElement(ActivationScreen, {
      status: expired,
      onChanged: async () => {},
      onReadOnly: () => {},
    }),
  );
  assert.ok(html.includes('Renew your Karivo license'));
  assert.ok(html.includes('Customer Bullion'));
  assert.ok(html.includes('Open existing records in read-only mode'));
  assert.ok(html.includes('Expired · read-only'));
  assert.match(licenseDate(expired.expiresAtUtc), /2027/);
});
