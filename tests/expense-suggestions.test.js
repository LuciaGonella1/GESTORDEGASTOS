import test from "node:test";
import assert from "node:assert/strict";
import { expenseSuggestions } from "../expense-suggestions.js";

test("suggests saved expense names for the selected account without accents or duplicate concepts", () => {
  const records = [
    { type: "expense", title: "CAFE" },
    { type: "expense", title: "Desayuno con café" },
    { type: "expense", title: "Café", accountId: "principal" },
    { type: "income", title: "Café reintegro", accountId: "principal" },
    { type: "expense", title: "Cápsulas", accountId: "thomi" },
  ];
  assert.deepEqual(expenseSuggestions(records, "principal", "C"), ["Café"]);
  assert.deepEqual(expenseSuggestions(records, "principal", "cafe"), ["Café", "Desayuno con café"]);
  assert.deepEqual(expenseSuggestions(records, "thomi", "ca"), ["Cápsulas"]);
  assert.deepEqual(expenseSuggestions(records, "principal", ""), []);
});
