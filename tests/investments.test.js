import test from "node:test";
import assert from "node:assert/strict";
import { investmentsForAccount, investmentTotals } from "../investments.js";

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
