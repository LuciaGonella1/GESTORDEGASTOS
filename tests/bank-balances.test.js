import test from "node:test";
import assert from "node:assert/strict";
import { bankBalances } from "../bank-balances.js";
import { occurrences, totals } from "../ledger.js";

test("bank balances use recorded movements and partial payments through today", () => {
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
  const [bank] = bankBalances({
    institutions: ["Galicia"], entries: occurrences(records, account), account, today: "2027-04-06",
  });
  assert.equal(bank.amount, 1750);
});

test("a transfer moves cash between banks and affects only the selected account's side", () => {
  const records = [
    { type: "transfer", amount: 1000, date: "2027-04-02", accountId: "a", toAccountId: "a",
      fromInstitution: "Galicia", toInstitution: "Santander" },
    { type: "transfer", amount: 250, date: "2027-04-03", accountId: "a", toAccountId: "b",
      fromInstitution: "Santander", toInstitution: "Galicia" },
  ];
  function view(account) {
    return bankBalances({ institutions: ["Galicia", "Santander"], entries: occurrences(records, account),
      account, today: "2027-04-04" }).map((bank) => bank.amount);
  }
  assert.deepEqual(view("a"), [-1000, 750]);
  assert.deepEqual(view("b"), [250, 0]);
  assert.equal(totals(occurrences(records, "a"), "2027-04").transfer, -250);
});
