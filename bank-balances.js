import { accountId } from "./ledger.js";

export function bankBalances({ institutions, entries, account, today }) {
  const balances = new Map(institutions.map((name) => [name, 0]));
  function post(name, amount, date) {
    if (!balances.has(name) || date > today) return;
    balances.set(name, balances.get(name) + amount);
  }

  for (const entry of entries) {
    if (entry.type === "transfer") {
      if (accountId(entry) === account) post(entry.fromInstitution, -entry.amount, entry.date);
      if (entry.toAccountId === account) post(entry.toInstitution, entry.amount, entry.date);
    } else if (entry.institution && entry.method !== "Efectivo") {
      if (entry.type === "expense" && entry.payments.length) {
        for (const payment of entry.payments) post(entry.institution, -payment.amount, payment.date);
      } else if (entry.settled) {
        post(entry.institution, (entry.type === "income" ? 1 : -1) * entry.amount, entry.paidDates?.[entry.index] ?? entry.date);
      }
    }
  }


  return [...balances].map(([name, amount]) => ({ name, amount }));
}
