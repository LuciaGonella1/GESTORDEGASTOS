import test from "node:test";
import assert from "node:assert/strict";
import { bankProjection, moneyBalances } from "../money-balances.js";
import { occurrences, totals } from "../ledger.js";

test("bank and cash balances use recorded movements and partial payments through today", () => {
  const account = "principal";
  const income = { accountId: account, type: "income", count: 1, institution: "Galicia", method: "Transferencia" };
  const records = [
    { ...income, amount: 500, date: "2027-04-01", paid: [0] },
    { ...income, amount: 1200, date: "2027-04-03", paid: [0] },
    { ...income, amount: 800, date: "2027-04-04", paid: [] },
    { ...income, amount: 350, date: "2027-04-02", paid: [0], paidDates: { 0: "2027-04-05" } },
    { ...income, amount: 600, date: "2027-04-03", paid: [0], method: "Efectivo" },
    { ...income, amount: 900, date: "2027-04-03", paid: [0], accountId: "other" },
    { accountId: account, type: "expense", count: 1, amount: 1000, date: "2027-04-10",
      institution: "Galicia", paid: [], installmentPayments: { 0: [
        { amount: 300, date: "2027-04-04" }, { amount: 100, date: "2027-04-09" },
      ] } },
  ];
  const balances = moneyBalances({
    institutions: ["Galicia"], entries: occurrences(records, account), account, today: "2027-04-06",
  });
  assert.deepEqual(balances, { bank: 1750, cash: 600 });
});

test("transfers move money between bank and cash for the selected account", () => {
  const records = [
    { type: "transfer", amount: 1000, date: "2027-04-02", accountId: "a", toAccountId: "a",
      fromInstitution: "Galicia", toInstitution: "Efectivo" },
    { type: "transfer", amount: 250, date: "2027-04-03", accountId: "a", toAccountId: "b",
      fromInstitution: "Santander", toInstitution: "Galicia" },
  ];
  function view(account) {
    return moneyBalances({ institutions: ["Galicia", "Santander"], entries: occurrences(records, account),
      account, today: "2027-04-04" });
  }
  assert.deepEqual(view("a"), { bank: -1250, cash: 1000 });
  assert.deepEqual(view("b"), { bank: 250, cash: 0 });
  assert.equal(totals(occurrences(records, "a"), "2027-04").transfer, -250);
});

test("bank projection carries earlier postings and subtracts only the unpaid portion", () => {
  const account = "principal";
  const records = [
    { type: "income", method: "Transferencia", amount: 200000, count: 1, date: "2027-03-30", paid: [0] },
    { type: "income", method: "Efectivo", amount: 8000, count: 1, date: "2027-04-02", paid: [0] },
    { type: "expense", method: "Débito", amount: 110000, count: 1, date: "2027-04-09", paid: [],
      installmentPayments: { 0: [{ amount: 40000, date: "2027-04-04" }] } },
    { type: "income", method: "Transferencia", amount: 17000, count: 1, date: "2027-04-22", paid: [] },
    { type: "expense", method: "Transferencia", amount: 10000, count: 1, date: "2027-05-01", paid: [] },
  ];
  const args = { institutions: [], entries: occurrences(records, account), account, today: "2027-04-05" };
  assert.deepEqual(bankProjection({ ...args, month: "2027-03" }), { balance: 200000, days: 0, daily: 0 });
  assert.deepEqual(bankProjection({ ...args, month: "2027-04" }), { balance: 107000, days: 26, daily: 4115 });
  assert.deepEqual(bankProjection({ ...args, month: "2027-05" }), { balance: 97000, days: 31, daily: 3129 });
});

test("a shortfall gives zero daily spending and overdue bank expenses remain pending", () => {
  const account = "principal";
  const entries = occurrences([
    { type: "expense", method: "Transferencia", amount: 30000, count: 1, date: "2027-01-10", paid: [] },
  ], account);
  assert.deepEqual(bankProjection({ institutions: [], entries, account, today: "2027-02-28", month: "2027-02" }),
    { balance: -30000, days: 1, daily: 0 });
});
