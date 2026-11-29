import test from "node:test";
import assert from "node:assert/strict";
import { filterHousehold } from "../household.js";
import { householdStarter } from "../household-starter.js";

const search = (query, section = "", status = "all") =>
  filterHousehold(householdStarter, { query, section, status }).map((item) => item.name);

test("finds partial words in any order and ignores case and accents", () => {
  assert.deepEqual(search("MADERA tab"), ["Tabla para cortar de madera"]);
  assert.deepEqual(search("tacitas CAFE"), ["Tácitas de café"]);
  assert.equal(search("electrodomesticos").length, 10);
});

test("handles a typo and combines section and ownership filters", () => {
  assert.deepEqual(search("microonads", "Electrodomésticos", "pending"), ["Microondas"]);
  assert.deepEqual(search("microonads", "Cocina", "pending"), []);
  assert.deepEqual(search("lechera", "Electrodomésticos", "pending"), []);
  assert.deepEqual(search("", "Electrodomésticos", "owned"), ["Lechera"]);
});
