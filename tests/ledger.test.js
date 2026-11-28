import test from "node:test";
import assert from "node:assert/strict";
import { cardDueDate, dailyBalances, occurrences, reminderEntries } from "../ledger.js";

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
