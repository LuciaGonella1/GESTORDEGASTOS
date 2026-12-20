import test from "node:test";
import assert from "node:assert/strict";
import { balanceProjection, moneyBalances, spendingAllowance, updateSpendingPlan } from "../money-balances.js";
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

test("combined projection carries earlier postings and subtracts only the unpaid portion", () => {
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
  assert.deepEqual(balanceProjection({ ...args, month: "2027-03" }), { bank: 200000, cash: 0, balance: 200000, days: 0, daily: 0 });
  assert.deepEqual(balanceProjection({ ...args, month: "2027-04" }), { bank: 107000, cash: 8000, balance: 115000, days: 26, daily: 4423 });
  assert.deepEqual(balanceProjection({ ...args, month: "2027-05" }), { bank: 97000, cash: 8000, balance: 105000, days: 31, daily: 3387 });
});

test("a shortfall gives zero daily spending and overdue bank expenses remain pending", () => {
  const account = "principal";
  const entries = occurrences([
    { type: "expense", method: "Transferencia", amount: 30000, count: 1, date: "2027-01-10", paid: [] },
  ], account);
  assert.deepEqual(balanceProjection({ institutions: [], entries, account, today: "2027-02-28", month: "2027-02" }),
    { bank: -30000, cash: 0, balance: -30000, days: 1, daily: 0 });
});

test("unused daily spending rolls forward through the month, including rounding remainders", () => {
  const plan = { start: "2027-04-28", balance: 300002 };
  assert.deepEqual(spendingAllowance(plan, { balance: 300002, days: 3 }, "2027-04-28"),
    { available: 100000, daily: 100000 });
  assert.deepEqual(spendingAllowance(plan, { balance: 300002, days: 2 }, "2027-04-29"),
    { available: 200001, daily: 100001 });
  assert.deepEqual(spendingAllowance(plan, { balance: 250002, days: 2 }, "2027-04-29"),
    { available: 150001, daily: 100001 });
  assert.deepEqual(spendingAllowance(plan, { balance: 250002, days: 1 }, "2027-04-30"),
    { available: 250002, daily: 100001 });
  assert.equal(spendingAllowance(plan, { balance: 100, days: 2 }, "2027-04-29").available, 0);
});

test("paying an expense already reserved in the projection preserves the allowance", () => {
  const account = "principal";
  const today = "2027-04-29";
  const income = { type: "income", method: "Transferencia", amount: 400000, count: 1, date: "2027-04-28", paid: [0] };
  const expense = { type: "expense", method: "Transferencia", amount: 100000, count: 1, date: today, paid: [] };
  const project = (record) => balanceProjection({ institutions: [], account, today, month: "2027-04",
    entries: occurrences([income, record], account) });
  const plan = { start: "2027-04-28", balance: 300000 };
  const before = spendingAllowance(plan, project(expense), today);
  const after = spendingAllowance(plan, project({ ...expense, paid: [0] }), today);
  assert.deepEqual(before, { available: 200000, daily: 100000 });
  assert.deepEqual(after, before);
});

test("cash commitments enter the same allowance and cash withdrawals keep the combined balance", () => {
  const account = "principal";
  const today = "2027-04-29";
  const common = { count: 1, date: today };
  const bankIncome = { ...common, type: "income", method: "Transferencia", paid: [0], amount: 400000 };
  const cashIncome = { ...common, type: "income", method: "Efectivo", paid: [], amount: 80000 };
  const cashExpense = { ...common, type: "expense", method: "Efectivo", paid: [], amount: 60000,
    installmentPayments: { 0: [{ date: today, amount: 20000 }] } };
  const withdrawal = { ...common, type: "transfer", accountId: account, toAccountId: account, amount: 50000,
    fromInstitution: "Galicia", toInstitution: "Efectivo" };
  const records = [bankIncome, cashIncome, cashExpense];
  const project = (entries) => balanceProjection({ institutions: ["Galicia"], account, today, month: "2027-04",
    entries: occurrences(entries, account) });
  assert.deepEqual(project(records), { bank: 400000, cash: 20000, balance: 420000, days: 2, daily: 210000 });
  assert.deepEqual(project([...records, withdrawal]), { bank: 350000, cash: 70000, balance: 420000, days: 2, daily: 210000 });
  assert.deepEqual(project([bankIncome, cashIncome, { ...cashExpense, paid: [0], installmentPayments: undefined }]),
    project(records));
});

test("an increase in available funds is spread over the remaining days", () => {
  const firstDay = "2027-04-26";
  const initial = { balance: 100000, days: 5 };
  const previous = updateSpendingPlan(undefined, initial, firstDay);
  const funded = { balance: 500000, days: 5 };
  const plan = updateSpendingPlan(previous, funded, firstDay);
  assert.deepEqual(spendingAllowance(plan, funded, firstDay), { available: 100000, daily: 100000 });
  assert.equal(updateSpendingPlan(plan, { ...funded, days: 4 }, "2027-04-27"), plan);
  assert.equal(spendingAllowance(plan, { ...funded, days: 4 }, "2027-04-27").available, 200000);
  assert.equal(spendingAllowance(plan, { ...funded, days: 3 }, "2027-04-28").available, 300000);
  const afterPurchase = { balance: 480000, days: 4 };
  const updated = updateSpendingPlan(plan, afterPurchase, "2027-04-27");
  assert.equal(spendingAllowance(updated, { ...afterPurchase, days: 3 }, "2027-04-28").available, 280000);
});

test("a later deposit leaves earlier unused amounts intact and starts its own daily share", () => {
  const initial = { balance: 500000, days: 5 };
  const plan = updateSpendingPlan(undefined, initial, "2027-04-26");
  const funded = { balance: 540000, days: 4 };
  const updated = updateSpendingPlan(plan, funded, "2027-04-27");
  assert.deepEqual(spendingAllowance(updated, funded, "2027-04-27"), { available: 210000, daily: 110000 });
  assert.equal(spendingAllowance(updated, { ...funded, days: 3 }, "2027-04-28").available, 320000);
});

test("a plan from an earlier app version starts with today's share, then rolls it forward", () => {
  const balance = 29274500;
  const previous = {
    start: "2026-12-01", balance: 36122800, lastBalance: balance, additions: {},
  };
  const today = "2026-12-20";
  const forecast = { balance, days: 12 };
  const plan = updateSpendingPlan(previous, forecast, today);
  assert.equal(plan.start, today);
  assert.equal(updateSpendingPlan(plan, forecast, today), plan);
  assert.deepEqual(spendingAllowance(plan, forecast, today), { available: 2439541, daily: 2439541 });
  assert.deepEqual(spendingAllowance(plan, { balance, days: 11 }, "2026-12-21"),
    { available: 4879083, daily: 2439542 });
});
