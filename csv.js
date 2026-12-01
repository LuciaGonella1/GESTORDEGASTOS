import { parseAmount } from "./amounts.js";

const required = ["fecha", "tipo", "concepto", "monto"];

function readRows(text, separator) {
  const field = separator === ";"
    ? /(?:"((?:[^"]|"")*)"|([^;"\r\n]*))([;\r\n]|$)/y
    : /(?:"((?:[^"]|"")*)"|([^,"\r\n]*))([,\r\n]|$)/y;
  const rows = [];
  let row = [];
  let offset = 0;
  while (offset <= text.length) {
    field.lastIndex = offset;
    const match = field.exec(text);
    if (!match) throw new Error("Revisá las comillas en la fila " + (rows.length + 1) + ".");
    row.push((match[1]?.replaceAll('""', '"') ?? match[2]).trim());
    offset = field.lastIndex;
    if (match[3] === separator) continue;
    if (row.some(Boolean)) rows.push(row);
    if (!match[3] || offset === text.length) break;
    if (match[3] === "\r" && text[offset] === "\n") offset++;
    row = [];
  }
  return rows;
}

function readDate(value) {
  const latin = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  const key = latin ? [latin[3], latin[2], latin[1]].join("-") : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || Number(key.slice(0, 4)) < 1900 ||
      Number(key.slice(0, 4)) > 9900 || !Number.isFinite(Date.parse(key)) ||
      new Date(key).toISOString().slice(0, 10) !== key) return null;
  return key;
}

function readAmount(value) {
  // CSV exports can use a decimal point when there are only one or two trailing digits.
  const normalized = /^\d+\.\d{1,2}$/.test(value) ? value.replace(".", ",") : value;
  const cents = parseAmount(normalized);
  return cents > 0 ? cents : null;
}

export function parseMovements(text) {
  text = text.replace(/^\uFEFF/, "").trim();
  const heading = text.split(/\r?\n/, 1)[0];
  const rows = readRows(text, heading.includes(";") ? ";" : ",");
  const headers = rows.shift()?.map((header) => header.toLowerCase()) ?? [];
  if (!required.every((column) => headers.includes(column)) || new Set(headers).size !== headers.length) {
    throw new Error("La primera fila debe incluir fecha, tipo, concepto y monto, sin columnas repetidas.");
  }
  if (!rows.length || rows.length > 2000) throw new Error("El archivo debe tener entre 1 y 2.000 movimientos.");

  const errors = [];
  const movements = [];
  for (const [index, values] of rows.entries()) {
    const record = Object.fromEntries(headers.map((name, column) => [name, values[column] ?? ""]));
    const date = readDate(record.fecha);
    const amount = readAmount(record.monto);
    const type = { ingreso: "income", gasto: "expense", egreso: "expense" }[record.tipo.toLowerCase()];
    const status = (record.estado || "").toLowerCase();
    const category = record.categoria || "";
    const note = record.detalle || "";
    const issues = [];
    if (values.length !== headers.length) issues.push("cantidad de columnas");
    if (!date) issues.push("fecha");
    if (!amount) issues.push("monto positivo");
    if (!["income", "expense"].includes(type)) issues.push("tipo");
    if (!record.concepto || record.concepto.length > 100) issues.push("concepto");
    if (category.length > 60) issues.push("categoría");
    if (note.length > 1000) issues.push("detalle");
    if (!["", "pendiente", type === "income" ? "cobrado" : "pagado"].includes(status)) issues.push("estado");
    if (issues.length) {
      errors.push("Registro " + (index + 1) + " · Revisá " + issues.join(", ") + ".");
      continue;
    }
    movements.push({ date, amount, type, title: record.concepto, category, note, method: "",
      count: 1, paid: status && status !== "pendiente" ? [0] : [] });
  }
  return { movements, errors };
}
