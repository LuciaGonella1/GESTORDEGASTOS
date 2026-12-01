import { accountId } from "./ledger.js";

const bankMethods = new Set(["Transferencia", "Débito", "Tarjeta de crédito"]);

export function moneyBalances({ institutions, entries, account, today }) {
  const balances = { bank: 0, cash: 0 };
  const banks = new Set(institutions);
  const location = (name) => name === "Efectivo" ? "cash" : banks.has(name) ? "bank" : null;
  function post(bucket, amount, date) {
    if (bucket && date <= today) balances[bucket] += amount;
  }

  for (const entry of entries) {
    if (entry.type === "transfer") {
      if (accountId(entry) === account) post(location(entry.fromInstitution), -entry.amount, entry.date);
      if (entry.toAccountId === account) post(location(entry.toInstitution), entry.amount, entry.date);
      continue;
    }
    const bucket = location(entry.method) ?? location(entry.institution) ?? (bankMethods.has(entry.method) ? "bank" : null);
    if (!bucket) continue;
    if (entry.type === "expense" && entry.payments.length) {
      for (const payment of entry.payments) post(bucket, -payment.amount, payment.date);
    } else if (entry.settled) {
      post(bucket, (entry.type === "income" ? 1 : -1) * entry.amount, entry.paidDates?.[entry.index] ?? entry.date);
    }
  }
  return balances;
}
