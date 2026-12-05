import { DAY, accountId, daysUntil, shiftMonth } from "./ledger.js";

const bankMethods = new Set(["Transferencia", "Débito", "Tarjeta de crédito"]);

function location(name, institutions) {
  return name === "Efectivo" ? "cash" : institutions.includes(name) ? "bank" : null;
}

function movementBucket(entry, institutions) {
  return location(entry.method, institutions) ?? location(entry.institution, institutions) ??
    (bankMethods.has(entry.method) ? "bank" : null);
}

export function moneyBalances({ institutions, entries, account, today }) {
  const balances = { bank: 0, cash: 0 };
  function post(bucket, amount, date) {
    if (bucket && date <= today) balances[bucket] += amount;
  }

  for (const entry of entries) {
    if (entry.type === "transfer") {
      if (accountId(entry) === account) post(location(entry.fromInstitution, institutions), -entry.amount, entry.date);
      if (entry.toAccountId === account) post(location(entry.toInstitution, institutions), entry.amount, entry.date);
      continue;
    }
    const bucket = movementBucket(entry, institutions);
    if (!bucket) continue;
    if (entry.type === "expense" && entry.payments.length) {
      for (const payment of entry.payments) post(bucket, -payment.amount, payment.date);
    } else if (entry.settled) {
      post(bucket, (entry.type === "income" ? 1 : -1) * entry.amount, entry.paidDates?.[entry.index] ?? entry.date);
    }
  }
  return balances;
}

export function bankProjection({ institutions, entries, account, today, month }) {
  const start = month + "-01";
  const end = new Date(Date.parse(shiftMonth(start, 1)) - DAY).toISOString().slice(0, 10);
  const days = Math.max(0, daysUntil(end, today > start ? today : start) + 1);
  const posted = moneyBalances({ institutions, entries, account, today: end }).bank;
  const pending = days ? entries.reduce((sum, entry) => {
    if (entry.date > end || entry.settled || movementBucket(entry, institutions) !== "bank") return sum;
    return sum + (entry.type === "income" ? 1 : -1) * entry.remaining;
  }, 0) : 0;
  const balance = posted + pending;
  return { balance, days, daily: days ? Math.floor(Math.max(0, balance) / days) : 0 };
}

export function spendingAllowance(plan, projection, today) {
  const elapsed = daysUntil(today, plan.start) + 1;
  const days = elapsed + projection.days - 1;
  const released = Math.floor(plan.balance * elapsed / days);
  const remaining = released + projection.balance - plan.balance;
  return {
    available: Math.max(0, Math.min(projection.balance, remaining)),
    daily: Math.floor(plan.balance / days),
  };
}
