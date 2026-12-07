import test from "node:test";
import assert from "node:assert/strict";
import { cardDueDate, dailyBalances, movementDays, occurrences, reminderEntries, totals } from "../ledger.js";

test("card cutoff advances dates after closing and restores the contractual day after February", () => {
  assert.equal(cardDueDate("2027-01-20", 20, 10), "2027-02-10");
  assert.equal(cardDueDate("2027-01-21", 20, 10), "2027-03-10");
  const rows = occurrences([{ amount: 10000, count: 3, type: "expense", date: "2028-02-15",
    card: { closing: 20, due: 31 }, paid: [0] }]);
  assert.deepEqual(rows.map((row) => [row.date, row.amount, row.settled]), [
    ["2028-02-29", 3334, true], ["2028-03-31", 3333, false], ["2028-04-30", 3333, false],
  ]);
});

test("monthly recurrence repeats full amounts and preserves individual payment states", () => {
  const rows = occurrences([{ amount: 12345, count: 1, repeat: 3, type: "expense", date: "2027-01-31", paid: [1] }]);
  assert.deepEqual(rows.map((row) => [row.date, row.amount, row.settled]), [
    ["2027-01-31", 12345, false], ["2027-02-28", 12345, true], ["2027-03-31", 12345, false],
  ]);
  assert.deepEqual(reminderEntries(rows, "2027-03-25", 5).map(({ date }) => date), ["2027-01-31"]);
  assert.equal(reminderEntries(rows, "2027-03-25", 6).length, 2);
});

test("daily projection detects shortfalls even when the month closes positive", () => {
  const days = dailyBalances([
    { date: "2027-02-03", type: "expense", amount: 10000 },
    { date: "2027-02-10", type: "income", amount: 20000 },
    { date: "2027-03-01", type: "expense", amount: 5000 },
  ], "2027-02", 5000);
  assert.equal(days.length, 28);
  assert.equal(days[2].balance, -5000);
  assert.equal(days.at(-1).balance, 15000);
});

test("a transfer affects only its two accounts and cancels in consolidated totals", () => {
  const month = "2027-04";
  const records = [
    { type: "income", amount: 10000, count: 1, paid: [0], date: "2027-04-01" },
    { type: "transfer", accountId: "principal", toAccountId: "wallet", amount: 3000, date: "2027-04-02" },
  ];
  const source = occurrences(records, "principal");
  const target = occurrences(records, "wallet");
  const combined = occurrences(records);
  assert.deepEqual(totals(source, month), { income: 10000, expense: 0, transfer: -3000 });
  assert.deepEqual(totals(target, month), { income: 0, expense: 0, transfer: 3000 });
  assert.deepEqual(totals(combined, month), { income: 10000, expense: 0, transfer: 0 });
  assert.deepEqual(occurrences(records, "other"), []);
  assert.equal(combined.filter((entry) => entry.type === "transfer").length, 1);
  assert.equal(dailyBalances(source, month, 0).at(-1).balance, 7000);
  assert.equal(dailyBalances(target, month, 0).at(-1).balance, 3000);
  assert.equal(dailyBalances(combined, month, 0).at(-1).balance, 10000);
  assert.deepEqual(reminderEntries(combined, "2027-04-03", 7), []);
});

test("partial payments affect only their installment and reduce the reminder balance", () => {
  const record = { type: "expense", date: "2027-04-03", amount: 120000, count: 4, paid: [1],
    installmentPayments: { 0: [{ amount: 10000, date: "2027-04-01" }] } };
  const entries = occurrences([record]);
  assert.deepEqual(entries.map(({ remaining, settled }) => [remaining, settled]),
    [[20000, false], [0, true], [30000, false], [30000, false]]);
  assert.equal(reminderEntries(entries, "2027-04-03", 7)[0].remaining, 20000);
  assert.equal(totals(entries, "2027-04").expense, 30000);
  record.installmentPayments[0].push({ amount: 20000, date: "2027-04-02" });
  assert.deepEqual(reminderEntries(occurrences([record]), "2027-04-03", 7), []);
});

test("an individual expense can retain a partial payment without changing its total", () => {
  const record = { type: "expense", date: "2027-04-03", amount: 19000000, count: 1, paid: [],
    installmentPayments: { 0: [{ amount: 8700000, date: "2027-04-01" }] } };
  const entries = occurrences([record]);
  assert.equal(entries[0].paidAmount, 8700000);
  assert.equal(entries[0].remaining, 10300000);
  assert.equal(entries[0].settled, false);
  assert.equal(totals(entries, "2027-04").expense, 19000000);
});

test("movement days put today first, followed by earlier dates and upcoming dates", () => {
  const date = "2027-04-09";
  const base = { date, amount: 100, count: 1, paid: [] };
  const entries = occurrences([
    { ...base, title: "Ingreso", type: "income", paid: [0] },
    { ...base, title: "Pendiente", type: "expense" },
    { ...base, title: "Pagado", type: "expense", paid: [0] },
    { ...base, title: "Fuera de la cuenta", type: "expense", accountId: "otra", paid: [0] },
    ...["02", "06", "10", "12"].map((day) => ({ ...base, date: "2027-04-" + day, type: "expense" })),
  ], "principal");
  const days = movementDays(entries, "2027-04", date);
  assert.deepEqual(days.map((day) => day.date.slice(-2)), ["09", "06", "02", "10", "12"]);
  assert.deepEqual(days[0].movements.map(({ entry }) => entry.title), ["Pagado", "Pendiente", "Ingreso"]);
  assert.equal(days[0].spent, 100);
  assert.deepEqual(movementDays([], "2027-04", date), [{ date, spent: 0, movements: [] }]);
});

test("daily spending follows the date of each payment and keeps the remainder on its due date", () => {
  const entry = { type: "expense", amount: 1000, count: 1, paid: [], date: "2027-05-10",
    installmentPayments: { 0: [
      { amount: 100, date: "2027-04-30" }, { amount: 250, date: "2027-05-03" },
      { amount: 150, date: "2027-05-03" },
    ] } };
  const entries = occurrences([entry]);
  const summarize = (month) => movementDays(entries, month, "2027-05-03").map((day) =>
    [day.date, day.spent, ...day.movements.map(({ amount, settled }) => [amount, settled])]);
  assert.deepEqual(summarize("2027-04"), [["2027-04-30", 100, [100, true]]]);
  assert.deepEqual(summarize("2027-05"), [["2027-05-03", 400, [400, true]], ["2027-05-10", 0, [500, false]]]);
  const legacy = occurrences([{ ...entry, installmentPayments: undefined, paid: [0], paidDates: { 0: "2027-05-02" } }]);
  assert.deepEqual(movementDays(legacy, "2027-05", "2027-05-03").map(({ date, spent }) => [date, spent]),
    [["2027-05-03", 0], ["2027-05-02", 1000]]);
});
