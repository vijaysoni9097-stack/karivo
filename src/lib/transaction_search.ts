import type { Bill, Party } from '../types';

export function matchesTransactionSearch(
  bill: Bill,
  party: Party | undefined,
  search: string,
): boolean {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  const issued = bill.details.party;
  const phones = [party?.phone ?? '', issued?.phone ?? ''];
  const text = [
    bill.partyName,
    party?.name,
    issued?.name,
    bill.number,
    ...phones,
    ...bill.lines.map((line) => line.itemName),
  ]
    .join(' ')
    .toLowerCase();
  if (text.includes(query)) return true;
  // A phone search should ignore spacing, country-code punctuation and dashes,
  // while text such as "Gold 50" must not become an unrelated phone search.
  if (!/^[+\d\s().-]+$/.test(query)) return false;
  const digits = query.replace(/\D/g, '');
  return !!digits && phones.some((phone) => phone.replace(/\D/g, '').includes(digits));
}
