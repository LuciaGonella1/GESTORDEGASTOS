import test from "node:test";
import assert from "node:assert/strict";
import { convertToDollars, investmentsForAccount, investmentTotals } from "../investments.js";

test("investment totals retain separate currency amounts in cents", () => {
  assert.deepEqual(investmentTotals([]), { ARS: 0, USD: 0 });
  assert.deepEqual(investmentTotals([
    { currency: "ARS", amount: 19000050 },
    { currency: "USD", amount: 28525 },
    { currency: "ARS", amount: 50 },
  ]), { ARS: 19000100, USD: 28525 });
});

test("account views exclude investments from other accounts and from the legacy queue", () => {
  const entries = [
    { accountId: "luchi", currency: "USD", amount: 14200 },
    { accountId: "thomi", currency: "ARS", amount: 28525 },
    { currency: "USD", amount: 700 },
  ];
  assert.deepEqual(investmentTotals(investmentsForAccount(entries, "luchi")), { ARS: 0, USD: 14200 });
  assert.deepEqual(investmentTotals(investmentsForAccount(entries, "thomi")), { ARS: 28525, USD: 0 });
  assert.deepEqual(investmentsForAccount(entries, "hogar"), []);
  assert.deepEqual(investmentsForAccount(entries, ""), []);
});

test("converting part or all of a peso saving credits USD on the same account", () => {
  const source = { id: "pesos", currency: "ARS", amount: 150000, accountId: "luchi", kind: "cash", date: "2026-12-01" };
  const other = { id: "other", currency: "ARS", amount: 50000, accountId: "thomi" };
  const entries = [source, other];
  const details = { pesos: 100000, dollars: 750, date: "2026-12-13", id: "dollars" };
  const partial = convertToDollars(entries, source, details);
  assert.deepEqual(investmentTotals(investmentsForAccount(partial, "luchi")), { ARS: 50000, USD: 750 });
  assert.equal(partial[1].kind, "cash");
  assert.equal(partial[1].date, details.date);
  assert.equal(partial[2], other);
  assert.equal(source.amount, 150000);
  const full = convertToDollars(entries, source, { ...details, pesos: source.amount });
  assert.deepEqual(investmentTotals(investmentsForAccount(full, "luchi")), { ARS: 0, USD: 750 });
  assert.equal(convertToDollars(entries, source, { ...details, pesos: source.amount + 1 }), null);
  assert.equal(convertToDollars(entries, source, { ...details, dollars: 0 }), null);
  assert.equal(convertToDollars(partial, source, details), null);
});
