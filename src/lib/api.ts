import { invoke, isTauri } from '@tauri-apps/api/core';
import type { Api } from '../types';
import { createDemoApi } from './demo';
import { businessDate } from './calculations';

export const isDesktop = isTauri();

const nativeApi: Api = {
  boot: () => invoke('boot'),
  licenseStatus: () => invoke('license_status'),
  importLicense: () => invoke('import_license'),
  exportActivationRequest: () => invoke('export_activation_request'),
  setup: (name, owner, password, openingCash = '0', openingDate = businessDate()) =>
    invoke('setup', { name, owner, password, openingCash, openingDate }),
  login: (owner, password) => invoke('login', { owner, password }),
  logout: (token) => invoke('logout', { token }),
  snapshot: (token) => invoke('snapshot', { token }),
  setOpeningCash: (token, input) => invoke('set_opening_cash', { token, input }),
  addExpense: (token, input) => invoke('add_expense', { token, input }),
  cancelExpense: (token, id, reason) => invoke('cancel_expense', { token, id, reason }),
  saveRate: (token, metal, date, amount) => invoke('save_rate', { token, metal, date, amount }),
  addType: (token, metal, name) => invoke('add_type', { token, metal, name }),
  archiveType: (token, id) => invoke('archive_type', { token, id }),
  addParty: (token, name, phone) => invoke('add_party', { token, name, phone }),
  saveParty: (token, input) => invoke('save_party', { token, input }),
  saveShop: (token, input) => invoke('save_shop', { token, input }),
  postBill: (token, input) => invoke('post_bill', { token, input }),
  recordPayment: (token, input) => invoke('record_payment', { token, input }),
  voidBill: (token, id, reason) => invoke('void_bill', { token, id, reason }),
  addOpeningStock: (token, input, note) => invoke('add_opening_stock', { token, input, note }),
  localBackup: (token) => invoke('local_backup', { token }),
  exportBackup: (token, password) => invoke('export_backup', { token, password }),
  restoreBackup: (password, confirmation, token) =>
    invoke('restore_backup', { token, password, confirmation }),
  restoreLocal: (token, id, confirmation) =>
    invoke('restore_local_snapshot', { token, id, confirmation }),
  printBill: (token) => invoke('print_bill', { token }),
};

export const api = isDesktop ? nativeApi : createDemoApi();
