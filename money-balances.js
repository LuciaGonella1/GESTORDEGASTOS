import { DAY, accountId, daysUntil, shiftMonth } from "./ledger.js";

const bankMethods = new Set(["Transferencia", "Débito", "Tarjeta de crédito"]);
const spendingPlanVersion = 2;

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

export function balanceProjection({ institutions, entries, account, today, month }) {
  const start = month + "-01";
  const end = new Date(Date.parse(shiftMonth(start, 1)) - DAY).toISOString().slice(0, 10);
  const days = Math.max(0, daysUntil(end, today > start ? today : start) + 1);
  const balances = moneyBalances({ institutions, entries, account, today: end });
  if (days) {
    for (const entry of entries) {
      if (entry.date > end || entry.settled) continue;
      const bucket = movementBucket(entry, institutions);
      if (bucket) balances[bucket] += (entry.type === "income" ? 1 : -1) * entry.remaining;
    }
  }
  const balance = balances.bank + balances.cash;
  return { ...balances, balance, days, daily: days ? Math.floor(Math.max(0, balance) / days) : 0 };
}

export function updateSpendingPlan(stored, projection, today) {
  const balance = projection.balance;
  if (stored?.version !== spendingPlanVersion || stored.start > today || (stored.lastBalance <= 0 && balance > 0)) {
    return { version: spendingPlanVersion, start: today, balance: Math.max(0, balance), lastBalance: balance, additions: {} };
  }
  const previous = stored.lastBalance ?? stored.balance;
  if (balance === previous && stored.additions) return stored;
  // Additional funds get their own daily share starting on the day they become available.
  const increase = Math.max(0, balance - previous);
  const additions = stored.additions ?? {};
  return {
    ...stored, lastBalance: balance,
    additions: increase ? { ...additions, [today]: (additions[today] ?? 0) + increase } : additions,
  };
}

export function spendingAllowance(plan, projection, today) {
  let budgeted = 0;
  let released = 0;
  let daily = 0;
  for (const [start, balance] of [[plan.start, plan.balance], ...Object.entries(plan.additions ?? {})]) {
    const elapsed = daysUntil(today, start) + 1;
    if (elapsed < 1) continue;
    const days = elapsed + projection.days - 1;
    budgeted += balance;
    const throughToday = Math.floor(balance * elapsed / days);
    released += throughToday;
    daily += throughToday - Math.floor(balance * (elapsed - 1) / days);
  }
  const remaining = released + projection.balance - budgeted;
  return {
    available: Math.max(0, Math.min(projection.balance, remaining)),
    daily,
  };
}
