import test from "node:test";
import assert from "node:assert/strict";
import { parseMovements } from "../csv.js";

test("imports Argentine dates, amounts, and quoted multiline details", () => {
  const csv = '\uFEFFfecha;tipo;concepto;monto;estado;detalle\r\n' +
    '29/02/2028;gasto;"Internet; hogar";1.234,50;pagado;"Dijo ""hola""\nSegundo renglón"';
  const { movements, errors } = parseMovements(csv);
  assert.deepEqual(errors, []);
  assert.deepEqual(movements[0], {
    date: "2028-02-29", amount: 123450, type: "expense", title: "Internet; hogar",
    paid: [0], method: "", note: 'Dijo "hola"\nSegundo renglón', category: "", count: 1,
  });
});

test("accepts comma-separated exports and reports invalid rows", () => {
  const { movements, errors } = parseMovements("fecha,tipo,concepto,monto,estado\n" +
    '2027-01-05,ingreso,Sueldo,"99,20",cobrado\n' +
    "2027-02-29,gasto,Error,-12,cobrado");
  assert.equal(movements[0].amount, 9920);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /fecha, monto positivo, estado/);
  assert.throws(() => parseMovements('fecha,tipo,concepto,monto\n2027-01-05,gasto,"Sin cerrar,25'), /comillas/);
});

test("imports grouped integers and preserves decimal point exports", () => {
  const { movements, errors } = parseMovements(
    "fecha;tipo;concepto;monto\n2027-01-01;gasto;Agrupado;20.000\n2027-01-01;gasto;Decimal;4000.25");
  assert.deepEqual(errors, []);
  assert.deepEqual(movements.map((entry) => entry.amount), [2_000_000, 400_025]);
});
