import test from "node:test";
import assert from "node:assert/strict";
import { formatAmount, parseAmount } from "../amounts.js";

test("reads the Argentine thousands and decimal separators without losing cents", () => {
  assert.equal(parseAmount("20.000"), 2_000_000);
  assert.equal(parseAmount("20.000,50"), 2_000_050);
  assert.equal(parseAmount("20000,5"), 2_000_050);
  assert.equal(parseAmount("-1.234.567,89"), -123_456_789);
  assert.equal(formatAmount(2_000_050), "20.000,50");
  assert.equal(parseAmount(formatAmount(199_999)), 199_999);
});

test("rejects ambiguous groups, extra decimals, non-numbers and out-of-range values", () => {
  for (const input of ["20.50", "2.0000", "1.00.000", "20,000", "1e5", "1.000.000.000", ""]) {
    assert.ok(Number.isNaN(parseAmount(input)), input);
  }
});
