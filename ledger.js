export const DAY = 86400000;
export const PRIMARY_ACCOUNT_ID = "principal";

export function accountId(entry) {
  return entry.accountId || PRIMARY_ACCOUNT_ID;
}

export function dateKey(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0")).join("-");
}

export function shiftMonth(key, offset) {
  const [year, month, day] = key.split("-").map(Number);
  const end = new Date(Date.UTC(year, month + offset, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + offset, Math.min(day, end)))
    .toISOString().slice(0, 10);
}

export function daysUntil(date, today) {
  return (Date.parse(date) - Date.parse(today)) / DAY;
}

export function installmentAmount(total, count, index) {
  return Math.floor(total / count) + Number(index < total % count);
}

export function occurrences(records, account = "") {
  return records.flatMap((record) => {
    if (record.type === "transfer") {
      const from = accountId(record);
      const to = record.toAccountId;
      if (account && account !== from && account !== to) return [];
      const transferDelta = from === to ? 0 : account === from ? -record.amount : account === to ? record.amount : 0;
      return [{ ...record, transferDelta, settled: true }];
    }
    if (account && accountId(record) !== account) return [];
    const firstDue = record.card ? cardDueDate(record.date, record.card.closing, record.card.due) : record.date;
    return Array.from({ length: record.repeat ?? record.count }, (_, index) => {
      const amount = installmentAmount(record.amount, record.count, index);
      const payments = record.installmentPayments?.[index] ?? [];
      const paidAmount = record.paid.includes(index) ? amount : payments.reduce((sum, payment) => sum + payment.amount, 0);
      const remaining = Math.max(0, amount - paidAmount);
      return {
        ...record,
        amount,
        date: record.card
          ? dayInMonth(shiftMonth(firstDue, index).slice(0, 7), record.card.due)
          : shiftMonth(record.date, index),
        index,
        payments,
        paidAmount,
        remaining,
        settled: remaining === 0,
      };
    });
  }).sort((left, right) => left.date.localeCompare(right.date));
}

export function totals(entries, month) {
  const result = { income: 0, expense: 0, transfer: 0 };
  for (const entry of entries) {
    if (!entry.date.startsWith(month)) continue;
    if (entry.type === "transfer") result.transfer += entry.transferDelta;
    else result[entry.type] += entry.amount;
  }
  return result;
}

export function paymentStatus(entry, today, lead = 7) {
  if (entry.type === "transfer") return ["", "Entre cuentas"];
  if (entry.settled) return ["paid", entry.type === "income" ? "Cobrado" : "Pagado"];
  const days = daysUntil(entry.date, today);
  if (entry.paidAmount > 0) {
    return [days < 0 ? "late" : "soon", days < 0 ? "Parcial · vencido" : "Pago parcial"];
  }
  if (days < 0) return ["late", "Vencido"];
  if (days <= lead) return ["soon", days === 0 ? "Vence hoy" : "Próximo"];
  return ["pending", "Pendiente"];
}

export function cardDueDate(purchase, closingDay, dueDay) {
  const purchaseMonth = purchase.slice(0, 7);
  const cutoff = dayInMonth(purchaseMonth, closingDay);
  const cycle = shiftMonth(purchaseMonth + "-01", purchase > cutoff ? 1 : 0).slice(0, 7);
  const due = dayInMonth(cycle, dueDay);
  return due > dayInMonth(cycle, closingDay)
    ? due
    : dayInMonth(shiftMonth(cycle + "-01", 1).slice(0, 7), dueDay);
}

function dayInMonth(month, day) {
  const last = new Date(Date.parse(shiftMonth(month + "-01", 1)) - DAY).getUTCDate();
  return month + "-" + String(Math.min(last, day)).padStart(2, "0");
}

export function dailyBalances(entries, month, opening) {
  const changes = new Map();
  for (const entry of entries) {
    if (!entry.date.startsWith(month)) continue;
    const signed = entry.type === "transfer" ? entry.transferDelta : entry.type === "income" ? entry.amount : -entry.amount;
    changes.set(entry.date, (changes.get(entry.date) ?? 0) + signed);
  }
  const days = Number(dayInMonth(month, 31).slice(-2));
  let balance = opening;
  return Array.from({ length: days }, (_, index) => {
    const date = dayInMonth(month, index + 1);
    const change = changes.get(date) ?? 0;
    balance += change;
    return { date, change, balance };
  });
}

export function reminderEntries(entries, today, lead) {
  return entries.filter((entry) => entry.type === "expense" && !entry.settled && daysUntil(entry.date, today) <= lead);
}
