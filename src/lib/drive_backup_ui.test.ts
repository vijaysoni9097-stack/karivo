import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DriveBackupCard } from '../components/DriveBackup';
import { ExportForm, RestoreForm } from '../components/Forms';
import type { Snapshot } from '../types';

const emptySnapshot: Snapshot = {
  shop: {
    name: 'Test shop',
    owner: 'owner',
    currency: 'INR',
    address: '',
    phone: '',
    gstin: '',
    stateCode: '',
  },
  cashOpening: null,
  expenses: [],
  itemTypes: [],
  rates: [],
  parties: [],
  bills: [],
  payments: [],
  stock: [],
  backups: [],
};

it('connects Drive without a password prompt and explains account-based protection', () => {
  const html = renderToStaticMarkup(
    createElement(DriveBackupCard, { desktop: true, token: 'test-token' }),
  );
  assert.ok(html.includes('Connect Google Drive'));
  assert.ok(html.includes('Drive access controls'));
  assert.ok(!html.includes('type="password"'));
});

it('exports and restores portable backups without asking for a secret', () => {
  const exportHtml = renderToStaticMarkup(
    createElement(ExportForm, {
      data: emptySnapshot,
      token: 'test-token',
      complete: async () => {},
    }),
  );
  const restoreHtml = renderToStaticMarkup(
    createElement(RestoreForm, { token: null, onRestored: async () => {} }),
  );
  assert.ok(exportHtml.includes('not encrypted'));
  assert.ok(!exportHtml.includes('type="password"'));
  assert.ok(!restoreHtml.includes('type="password"'));
  assert.ok(!restoreHtml.includes('recovery passphrase'));
});
