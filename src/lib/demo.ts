// Browser-only sample workspace. It intentionally keeps everything in memory;
// the installed desktop app always uses the native SQLite service instead.
import type {
  Api,
  Bill,
  BillInput,
  BillKind,
  Snapshot,
  BillDetails,
  OpeningBalances,
  Shop,
  StockSource,
} from '../types';
import { emptyBalances, roughSummary, signedUnits, taxAmounts } from './billing';
import { businessDate, calculate, formatUnits, parseUnits, totalMoney } from './calculations';
import { dateRangeError } from './reports';
import { normalizeExpense } from './expenses';

type Lot = {
  id: string;
  itemTypeId: string;
  purity: string;
  weight: bigint;
  originalWeight: bigint;
  billId: string | null;
  source: StockSource['source'];
  createdAt: string;
};

export function createDemoApi(): Api {
  const today = businessDate();
  const data: Snapshot = {
    cashOpening: null,
    expenses: [],
    shop: {
      name: 'Karivo Bullion',
      owner: 'Owner',
      currency: 'INR',
      address: 'Sample shop, Varanasi, Uttar Pradesh 221001',
      phone: '+91 90000 00000',
      gstin: '09ABCDE1234F1Z5',
      stateCode: '09',
    },
    itemTypes: [
      { id: 'gold-batiya', metal: 'gold', name: 'Batiya', active: true },
      { id: 'gold-bread', metal: 'gold', name: 'Bread', active: true },
      { id: 'silver-batiya', metal: 'silver', name: 'Batiya', active: true },
      { id: 'silver-bread', metal: 'silver', name: 'Bread', active: true },
    ],
    rates: [
      {
        id: 'rate-gold',
        metal: 'gold',
        date: today,
        amount: '8250.00',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'rate-silver',
        metal: 'silver',
        date: today,
        amount: '98.50',
        createdAt: new Date().toISOString(),
      },
    ],
    parties: [
      {
        id: 'mehta',
        name: 'Mehta Bullion',
        phone: '+91 98765 43210',
        address: 'Sample address, Uttar Pradesh 221001',
        gstin: '09ABCDE1234F1Z5',
        stateCode: '09',
        opening: emptyBalances(),
        balances: emptyBalances(),
        receivable: '0.00',
        payable: '0.00',
      },
      {
        id: 'aarav',
        name: 'Aarav Jewellers',
        phone: '+91 98200 12345',
        address: 'Sample address, Uttar Pradesh 221001',
        gstin: '09ABCDE1234F1Z5',
        stateCode: '09',
        opening: emptyBalances(),
        balances: emptyBalances(),
        receivable: '0.00',
        payable: '0.00',
      },
      {
        id: 'shree',
        name: 'Shree Metals',
        phone: '+91 99100 56789',
        address: 'Sample address, Uttar Pradesh 221001',
        gstin: '09ABCDE1234F1Z5',
        stateCode: '09',
        opening: emptyBalances(),
        balances: emptyBalances(),
        receivable: '0.00',
        payable: '0.00',
      },
    ],
    bills: [],
    payments: [],
    stock: [],
    backups: [],
  };
  let lots: Lot[] = [];
  const allocations = new Map<string, { lotId: string; weight: bigint }[]>();
  const session = { token: 'browser-preview', shop: data.shop };
  const desktopOnly = () => {
    throw new Error(
      'Open the installed desktop app to back up or restore real records. Browser preview has sample data only.',
    );
  };
  function recalculate() {
    for (const bill of data.bills)
      bill.paid = totalMoney(
        data.payments.filter((p) => p.billId === bill.id && !p.reversed).map((p) => p.amount),
      );
    for (const party of data.parties) {
      const values: Record<keyof OpeningBalances, bigint> = {
        saleCash: signedUnits(party.opening.saleCash, 2),
        purchaseCash: signedUnits(party.opening.purchaseCash, 2),
        saleGold: signedUnits(party.opening.saleGold, 8),
        purchaseGold: signedUnits(party.opening.purchaseGold, 8),
        saleSilver: signedUnits(party.opening.saleSilver, 8),
        purchaseSilver: signedUnits(party.opening.purchaseSilver, 8),
      };
      for (const bill of data.bills.filter(
        (b) => b.partyId === party.id && b.status === 'posted',
      )) {
        values[`${bill.kind}Cash`] += parseUnits(bill.total, 2) - parseUnits(bill.paid, 2);
        const rough = bill.details.rough;
        if (rough && !rough.cashSettlement) {
          const key =
            `${bill.kind}${rough.metal === 'gold' ? 'Gold' : 'Silver'}` as keyof OpeningBalances;
          values[key] += signedUnits(rough.newFine, 8) - signedUnits(rough.jamaFine, 8);
        }
      }
      for (const key of Object.keys(values) as (keyof OpeningBalances)[])
        party.balances[key] = formatUnits(
          values[key],
          key.endsWith('Cash') ? 2 : 8,
          key.endsWith('Cash') ? false : true,
        );
      const positive = (n: bigint) => (n > 0n ? n : 0n);
      party.receivable = formatUnits(
        positive(values.saleCash) + positive(-values.purchaseCash),
        2,
        false,
      );
      party.payable = formatUnits(
        positive(values.purchaseCash) + positive(-values.saleCash),
        2,
        false,
      );
    }
    const groups = new Map<
      string,
      { itemTypeId: string; purity: string; weight: bigint; sources: StockSource[] }
    >();
    for (const lot of lots.filter((l) => l.weight > 0n)) {
      const key = `${lot.itemTypeId}:${lot.purity}`;
      const current = groups.get(key) ?? {
        itemTypeId: lot.itemTypeId,
        purity: lot.purity,
        weight: 0n,
        sources: [],
      };
      current.weight += lot.weight;
      const bill = data.bills.find((bill) => bill.id === lot.billId);
      current.sources.push({
        id: lot.id,
        source: lot.source,
        billId: lot.billId,
        billNumber: bill?.number ?? null,
        supplierInvoiceNumber: bill?.details.tax?.supplierInvoiceNumber ?? '',
        partyName: bill?.partyName ?? '',
        date: bill?.date ?? null,
        createdAt: lot.createdAt,
        originalWeight: formatUnits(lot.originalWeight, 3),
        remainingWeight: formatUnits(lot.weight, 3),
        fineWeight: formatUnits(lot.weight * parseUnits(lot.purity, 3), 8),
      });
      groups.set(key, current);
    }
    data.stock = [...groups.values()].map((group) => {
      const item = data.itemTypes.find((t) => t.id === group.itemTypeId)!;
      return {
        itemTypeId: item.id,
        itemName: item.name,
        metal: item.metal,
        purity: group.purity,
        weight: formatUnits(group.weight, 3),
        fineWeight: formatUnits(group.weight * parseUnits(group.purity, 3), 8),
        sources: group.sources,
      };
    });
  }
  function post(input: BillInput): string {
    if (data.bills.some((b) => b.id === input.requestId)) return input.requestId;
    const party = data.parties.find((p) => p.id === input.partyId);
    if (!party || !input.lines.length) throw new Error('Choose a party and add an item.');
    recalculate();
    const lines = input.lines.map((line, index) => {
      const item = data.itemTypes.find((t) => t.id === line.itemTypeId && t.active);
      if (!item) throw new Error('Choose an active item type.');
      const rate = data.rates.find((r) => r.metal === item.metal && r.date === input.date);
      const amount = line.rate ?? rate?.amount;
      if (amount === undefined)
        throw new Error(`Enter the ${item.metal} rate per fine gram on this bill.`);
      const result = calculate(line.weight, line.purity, amount);
      return {
        id: crypto.randomUUID(),
        ...line,
        itemName: item.name,
        metal: item.metal,
        purity: formatUnits(parseUnits(line.purity, 3), 3),
        fineWeight: result.fineWeight,
        value:
          input.documentType === 'temp' && !input.rough?.cashPricing
            ? formatUnits(parseUnits(input.rough?.lineAmounts[index] ?? '0', 2), 2, false)
            : result.value,
        rate: formatUnits(parseUnits(amount, 2), 2, false),
      };
    });
    const details: BillDetails = {
      shop: structuredClone(data.shop),
      party: structuredClone(party),
      tax: null,
      rough: null,
    };
    let taxTotal = 0n;
    if (input.documentType === 'gst') {
      if (!input.tax || input.tax.lines.length !== lines.length)
        throw new Error('Complete the GST invoice fields.');
      const partner: Shop = {
        name: party.name,
        address: party.address,
        phone: party.phone,
        gstin: party.gstin,
        stateCode: party.stateCode,
        owner: '',
        currency: 'INR',
      };
      const seller = structuredClone(input.kind === 'sale' ? data.shop : partner);
      const buyer = structuredClone(input.kind === 'sale' ? partner : data.shop);
      if (!seller.gstin || !seller.stateCode || !seller.address || !buyer.address)
        throw new Error('Add supplier GST details and both addresses first.');
      const taxLines = lines.map((line, index) => {
        const t = input.tax!.lines[index];
        if (!/^(?:\d{4}|\d{6}|\d{8})$/.test(t.hsn)) throw new Error('Choose a valid HSN code.');
        const amounts = taxAmounts(
          parseUnits(line.value, 2),
          t.gstRate,
          seller.stateCode !== input.tax!.placeOfSupply,
        );
        taxTotal += amounts.total;
        return {
          ...t,
          taxable: line.value,
          cgst: formatUnits(amounts.cgst, 2, false),
          sgst: formatUnits(amounts.sgst, 2, false),
          igst: formatUnits(amounts.igst, 2, false),
        };
      });
      details.tax = {
        seller,
        buyer,
        placeOfSupply: input.tax.placeOfSupply,
        supplierInvoiceNumber: input.tax.supplierInvoiceNumber,
        taxable: totalMoney(lines.map((l) => l.value)),
        cgst: totalMoney(taxLines.map((l) => l.cgst)),
        sgst: totalMoney(taxLines.map((l) => l.sgst)),
        igst: totalMoney(taxLines.map((l) => l.igst)),
        lines: taxLines,
      };
    }
    if (input.documentType === 'temp') {
      if (!input.rough) throw new Error('Enter temporary bill details.');
      const jama = input.rough.jama.map((line) => {
        const item = data.itemTypes.find((t) => t.id === line.itemTypeId && t.active);
        if (!item) throw new Error('Choose a Jama item.');
        const c = calculate(line.weight, line.purity, '1');
        return {
          id: crypto.randomUUID(),
          ...line,
          itemName: item.name,
          metal: item.metal,
          fineWeight: c.fineWeight,
          value: '0.00',
          rate: '0.00',
        };
      });
      details.rough = roughSummary(
        lines,
        input.rough.badlaPercent,
        jama,
        party,
        input.kind,
        input.payment,
        input.rough.cashPricing,
      );
    }
    const total =
      details.rough?.cashSettlement?.totalCash ??
      formatUnits(parseUnits(totalMoney(lines.map((l) => l.value)), 2) + taxTotal, 2, false);
    if (parseUnits(input.payment, 2) > parseUnits(total, 2))
      throw new Error('Payment exceeds the bill total.');
    const workingLots = lots.map((l) => ({ ...l }));
    const used: { lotId: string; weight: bigint }[] = [];
    for (const line of lines) {
      if (input.kind === 'purchase')
        workingLots.push({
          id: crypto.randomUUID(),
          itemTypeId: line.itemTypeId,
          purity: line.purity,
          weight: parseUnits(line.weight, 3),
          originalWeight: parseUnits(line.weight, 3),
          billId: input.requestId,
          source: 'purchase',
          createdAt: new Date().toISOString(),
        });
      else {
        let needed = parseUnits(line.weight, 3);
        for (const lot of workingLots.filter(
          (l) => l.itemTypeId === line.itemTypeId && l.purity === line.purity,
        )) {
          const take = needed < lot.weight ? needed : lot.weight;
          if (take > 0n) {
            lot.weight -= take;
            needed -= take;
            used.push({ lotId: lot.id, weight: take });
          }
        }
        if (needed > 0n)
          throw new Error(
            `Not enough ${line.metal} ${line.itemName} at ${line.purity}% tunch. Record a purchase or opening stock first.`,
          );
      }
    }
    for (const line of details.rough?.jama ?? []) {
      const weight = parseUnits(line.weight, 3);
      if (input.kind === 'sale')
        workingLots.push({
          id: crypto.randomUUID(),
          itemTypeId: line.itemTypeId,
          purity: formatUnits(parseUnits(line.purity, 3), 3),
          weight,
          originalWeight: weight,
          billId: input.requestId,
          source: 'jama',
          createdAt: new Date().toISOString(),
        });
      else {
        let needed = weight;
        for (const lot of workingLots.filter(
          (l) =>
            l.itemTypeId === line.itemTypeId &&
            parseUnits(l.purity, 3) === parseUnits(line.purity, 3),
        )) {
          const take = needed < lot.weight ? needed : lot.weight;
          if (take > 0n) {
            lot.weight -= take;
            needed -= take;
            used.push({ lotId: lot.id, weight: take });
          }
        }
        if (needed > 0n) throw new Error('Not enough matching stock to issue Jama metal.');
      }
    }
    lots = workingLots;
    allocations.set(input.requestId, used);
    const sequence =
      data.bills.filter((b) => b.kind === input.kind && b.documentType === input.documentType)
        .length + 1;
    const bill: Bill = {
      id: input.requestId,
      number: `${input.documentType === 'temp' ? 'T' : input.documentType === 'gst' ? 'G' : 'L'}${input.kind === 'sale' ? 'S' : 'P'}2627-${String(sequence).padStart(5, '0')}`,
      kind: input.kind,
      date: input.date,
      partyId: party.id,
      partyName: party.name,
      total,
      paid: '0.00',
      status: 'posted',
      note: input.note,
      createdAt: new Date().toISOString(),
      lines,
      documentType: input.documentType,
      details,
    };
    data.bills.unshift(bill);
    if (parseUnits(input.payment, 2) > 0n)
      data.payments.unshift({
        id: crypto.randomUUID(),
        billId: bill.id,
        billNumber: bill.number,
        partyName: party.name,
        kind: bill.kind,
        amount: input.payment,
        date: bill.date,
        mode: input.paymentMode,
        reference: 'At posting',
        reversed: false,
      });
    recalculate();
    return bill.id;
  }
  const api: Api = {
    boot: async () => ({ initialized: true, shopName: data.shop.name, license: null }),
    licenseStatus: async () => ({
      state: 'preview',
      installationId: 'Browser preview has no real activation ID',
      customerName: 'Sample workspace',
      licenseId: null,
      validFromUtc: null,
      expiresAtUtc: null,
      daysRemaining: 0,
      canRead: true,
      canWrite: true,
      message: 'Licensing is available in the installed desktop app.',
    }),
    importLicense: async () => {
      throw new Error('Use the installed desktop app to activate from a pendrive.');
    },
    exportActivationRequest: async () => {
      throw new Error('Use the installed desktop app to export its computer ID.');
    },
    setup: async (_name, _owner, _password, openingCash = '0', openingDate = today) => {
      const amount = parseUnits(openingCash, 2);
      if (
        amount > 1_000_000_000_000_000n ||
        !openingDate ||
        openingDate > today ||
        dateRangeError({ from: openingDate, to: openingDate })
      )
        throw new Error('Enter valid opening cash and a date on or before today.');
      data.cashOpening = {
        amount: formatUnits(amount, 2, false),
        date: openingDate,
        createdAt: new Date().toISOString(),
      };
      return session;
    },
    login: async () => session,
    logout: async () => {},
    snapshot: async () => {
      recalculate();
      return structuredClone(data);
    },
    setOpeningCash: async (_, input) => {
      const amount = parseUnits(input.amount, 2);
      if (
        amount > 1_000_000_000_000_000n ||
        !input.date ||
        input.date > today ||
        dateRangeError({ from: input.date, to: input.date })
      )
        throw new Error('Enter valid opening cash and a date on or before today.');
      const normalized = formatUnits(amount, 2, false);
      if (data.cashOpening) {
        if (data.cashOpening.amount !== normalized || data.cashOpening.date !== input.date)
          throw new Error(
            'Opening cash is already set. It cannot be changed because that would rewrite the cash book.',
          );
        return;
      }
      data.cashOpening = {
        amount: normalized,
        date: input.date,
        createdAt: new Date().toISOString(),
      };
    },
    addExpense: async (_, input) => {
      const normalized = normalizeExpense(input);
      const existing = data.expenses.find((expense) => expense.id === normalized.requestId);
      if (existing) {
        if (
          (['date', 'category', 'amount', 'mode', 'payee', 'note'] as const).some(
            (key) => existing[key] !== normalized[key],
          )
        )
          throw new Error(
            'This expense request was already saved with different details. Start a new expense.',
          );
        return existing.id;
      }
      const { requestId, ...details } = normalized;
      data.expenses.unshift({
        ...details,
        id: requestId,
        status: 'posted',
        createdAt: new Date().toISOString(),
        cancelledAt: null,
        cancellationReason: '',
      });
      return requestId;
    },
    cancelExpense: async (_, id, reason) => {
      const clean = reason.trim();
      if (!clean || [...clean].length > 300 || /[\u0000-\u001f\u007f-\u009f]/.test(clean))
        throw new Error('Enter a cancellation reason (up to 300 characters).');
      const expense = data.expenses.find((expense) => expense.id === id);
      if (!expense) throw new Error('Expense not found.');
      if (expense.status === 'void') return;
      expense.status = 'void';
      expense.cancelledAt = new Date().toISOString();
      expense.cancellationReason = clean;
    },
    saveRate: async (_, metal, date, amount) => {
      calculate('1', '100', amount);
      data.rates.unshift({
        id: crypto.randomUUID(),
        metal,
        date,
        amount,
        createdAt: new Date().toISOString(),
      });
    },
    addType: async (_, metal, name) => {
      if (!name.trim()) throw new Error('Enter an item name.');
      if (
        data.itemTypes.some(
          (t) => t.metal === metal && t.name.toLowerCase() === name.trim().toLowerCase(),
        )
      )
        throw new Error('That item type already exists.');
      data.itemTypes.push({ id: crypto.randomUUID(), metal, name: name.trim(), active: true });
    },
    archiveType: async (_, id) => {
      const item = data.itemTypes.find((t) => t.id === id);
      if (item) item.active = !item.active;
    },
    addParty: async (_, name, phone) => {
      if (!name.trim()) throw new Error('Enter a party name.');
      if (data.parties.some((p) => p.name.toLowerCase() === name.trim().toLowerCase()))
        throw new Error('That party already exists.');
      data.parties.push({
        id: crypto.randomUUID(),
        name: name.trim(),
        phone,
        address: 'Sample address, Uttar Pradesh 221001',
        gstin: '09ABCDE1234F1Z5',
        stateCode: '09',
        opening: emptyBalances(),
        balances: emptyBalances(),
        receivable: '0.00',
        payable: '0.00',
      });
    },
    saveParty: async (_, input) => {
      if (!input.name.trim()) throw new Error('Enter a customer/supplier name.');
      if (
        data.parties.some(
          (p) => p.id !== input.id && p.name.toLowerCase() === input.name.trim().toLowerCase(),
        )
      )
        throw new Error('That name already exists.');
      const existing = data.parties.find((p) => p.id === input.id);
      if (
        existing &&
        data.bills.some((b) => b.partyId === existing.id) &&
        JSON.stringify(existing.opening) !== JSON.stringify(input.opening)
      )
        throw new Error('Opening balances are locked after a bill exists.');
      const normalized = {
        ...input,
        id: input.id ?? crypto.randomUUID(),
        opening: { ...input.opening },
        balances: { ...input.opening },
        receivable: '0.00',
        payable: '0.00',
      };
      if (existing) Object.assign(existing, normalized);
      else data.parties.push(normalized);
      recalculate();
    },
    saveShop: async (_, input) => {
      Object.assign(data.shop, input);
    },
    postBill: async (_, input) => post(input),
    recordPayment: async (_, input) => {
      if (data.payments.some((p) => p.id === input.requestId)) return;
      const bill = data.bills.find((b) => b.id === input.billId && b.status === 'posted');
      if (!bill) throw new Error('Choose a posted bill.');
      const amount = parseUnits(input.amount, 2);
      if (amount <= 0n || amount > parseUnits(bill.total, 2) - parseUnits(bill.paid, 2))
        throw new Error('Enter a payment within the outstanding balance.');
      if (input.date < bill.date) throw new Error('Payment date cannot precede the bill date.');
      data.payments.unshift({
        ...input,
        id: input.requestId,
        billNumber: bill.number,
        partyName: bill.partyName,
        kind: bill.kind,
        reversed: false,
      });
      recalculate();
    },
    voidBill: async (_, id, reason) => {
      if (!reason.trim()) throw new Error('Enter a cancellation reason.');
      const bill = data.bills.find((b) => b.id === id);
      if (!bill || bill.status === 'void') return;
      if (bill.documentType === 'gst')
        throw new Error('Issued GST bills need a credit/debit-note correction workflow.');
      const working = lots.map((l) => ({ ...l }));
      for (const used of allocations.get(id) ?? []) {
        const lot = working.find((l) => l.id === used.lotId);
        if (lot) lot.weight += used.weight;
      }
      if (working.some((l) => l.billId === id && l.weight !== l.originalWeight))
        throw new Error('Reverse dependent trades using this bill or its Jama stock first.');
      lots = working.filter((l) => l.billId !== id);
      bill.status = 'void';
      data.payments
        .filter((p) => p.billId === id)
        .forEach((p) => {
          p.reversed = true;
        });
      recalculate();
    },
    addOpeningStock: async (_, input, note) => {
      if (!note.trim()) throw new Error('Add an opening stock note.');
      calculate(input.weight, input.purity, '1');
      lots.push({
        id: crypto.randomUUID(),
        itemTypeId: input.itemTypeId,
        purity: formatUnits(parseUnits(input.purity, 3), 3),
        weight: parseUnits(input.weight, 3),
        originalWeight: parseUnits(input.weight, 3),
        billId: null,
        source: 'opening',
        createdAt: new Date().toISOString(),
      });
      recalculate();
    },
    localBackup: async () => desktopOnly(),
    exportBackup: async () => desktopOnly(),
    restoreBackup: async () => desktopOnly(),
    restoreLocal: async () => desktopOnly(),
    printBill: async () => {
      window.print();
    },
  };
  for (const [kind, partyId, itemTypeId, weight, purity, payment] of [
    ['purchase', 'mehta', 'gold-batiya', '100', '99.9', '500000'],
    ['purchase', 'shree', 'silver-bread', '2000', '99.9', '196803'],
    ['sale', 'aarav', 'gold-batiya', '12.5', '99.9', '75000'],
    ['sale', 'aarav', 'silver-bread', '250', '99.9', '10000'],
  ])
    post({
      requestId: crypto.randomUUID(),
      kind: kind as BillKind,
      partyId,
      date: today,
      lines: [{ itemTypeId, weight, purity }],
      payment,
      paymentMode: 'bank',
      note: '',
      documentType: 'legacy',
      tax: null,
      rough: null,
    });
  return api;
}
