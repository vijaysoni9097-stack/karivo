// All business calculations use integers. Strings cross the native boundary so
// large values and decimal inputs never lose precision through JSON numbers.
export function parseUnits(input: string, decimals: number): bigint {
  const value = input.trim();
  if (!new RegExp(`^\\d+(?:\\.\\d{1,${decimals}})?$`).test(value)) {
    throw new Error(`Enter a positive number with at most ${decimals} decimal places.`);
  }
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0'));
}

export function formatUnits(value: bigint, decimals: number, trim = true): string {
  const sign = value < 0n ? '-' : '';
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, '0');
  const fraction = decimals ? digits.slice(-decimals) : '';
  const tail = trim ? fraction.replace(/0+$/, '') : fraction;
  return `${sign}${decimals ? digits.slice(0, -decimals) : digits}${tail ? `.${tail}` : ''}`;
}

export function calculate(weight: string, purity: string, rate: string) {
  const mg = parseUnits(weight, 3);
  const tunch = parseUnits(purity, 3);
  const paisePerGram = parseUnits(rate, 2);
  if (mg <= 0n || mg > 1_000_000_000n)
    throw new Error('Weight must be between 0.001 and 1,000,000 g.');
  if (tunch <= 0n || tunch > 100_000n)
    throw new Error('Tunch must be greater than 0 and at most 100%.');
  if (paisePerGram <= 0n || paisePerGram > 1_000_000_000n)
    throw new Error('Rate must be between 0.01 and 10,000,000 per gram.');
  const fineUnits = mg * tunch; // grams at scale 10^8
  const paise = (fineUnits * paisePerGram + 50_000_000n) / 100_000_000n;
  return { fineWeight: formatUnits(fineUnits, 8), value: formatUnits(paise, 2, false), paise };
}

export function totalMoney(values: string[]): string {
  return formatUnits(
    values.reduce((sum, value) => sum + parseUnits(value, 2), 0n),
    2,
    false,
  );
}

export function outstanding(total: string, paid: string): string {
  return formatUnits(parseUnits(total, 2) - parseUnits(paid, 2), 2, false);
}

export function businessDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function money(value: string, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(Number(value));
}

export function grams(value: string): string {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 8 }).format(Number(value));
}

export function displayDate(value: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${value}T12:00:00+05:30`));
}
