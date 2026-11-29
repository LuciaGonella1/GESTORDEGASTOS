import test from "node:test";
import assert from "node:assert/strict";
import { investmentTotals } from "../investments.js";

test("investment totals retain separate currency amounts in cents", () => {
  assert.deepEqual(investmentTotals([]), { ARS: 0, USD: 0 });
  assert.deepEqual(investmentTotals([
    { currency: "ARS", amount: 19000050 },
    { currency: "USD", amount: 28525 },
    { currency: "ARS", amount: 50 },
  ]), { ARS: 19000100, USD: 28525 });
});
