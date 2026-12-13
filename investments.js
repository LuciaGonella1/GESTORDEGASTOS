import { formatAmount, parseAmount } from "./amounts.js";

export const institutions = ["Galicia", "Santander", "Mercado Pago", "Naranja X", "Nación"];
const currencies = {
  ARS: new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", currencyDisplay: "code" }),
  USD: new Intl.NumberFormat("es-AR", { style: "currency", currency: "USD", currencyDisplay: "code" }),
};

export function investmentTotals(entries) {
  const totals = { ARS: 0, USD: 0 };
  for (const entry of entries) totals[entry.currency] += entry.amount;
  return totals;
}

export function investmentsForAccount(entries, id) {
  return id ? entries.filter((entry) => entry.accountId === id) : [];
}

export function convertToDollars(entries, source, { pesos, dollars, date, id }) {
  if (!entries.includes(source) || source.currency !== "ARS" ||
      !Number.isSafeInteger(pesos) || pesos < 1 || pesos > source.amount ||
      !Number.isSafeInteger(dollars) || dollars < 1 || dollars > 99999999999) return null;
  const converted = {
    ...source, id, date, currency: "USD", amount: dollars,
    exchangeSourceId: source.exchangeSourceId ?? source.id,
  };
  return entries.flatMap((entry) => {
    if (entry !== source) return [entry];
    return pesos === source.amount ? [converted] : [{ ...source, amount: source.amount - pesos }, converted];
  });
}

export function connectInvestments({ get, element, toast, dateKey, accounts, selectedAccount, read, write }) {
  const dialog = get("investment-editor");
  const form = get("investment-form");
  const field = (name) => form.elements.namedItem(name);
  const format = (amount, currency) => currencies[currency].format(amount / 100);
  const dateFormat = new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeZone: "UTC" });
  let editingId = null;

  const exchangeDialog = get("investment-exchange");
  const exchangeForm = get("investment-exchange-form");
  let exchangeSource = null;

  field("institution").append(...institutions.map((name) => new Option(name, name)));

  function syncKind() {
    const invested = field("kind").value === "invested";
    get("investment-institution").hidden = !invested;
    field("institution").disabled = !invested;
  }

  function open(entry = null) {
    editingId = entry?.id ?? null;
    form.reset();
    get("investment-error").textContent = "";
    get("investment-editor-title").textContent = entry ? "Editar ahorro" : "Agregar ahorro";
    get("investment-delete").hidden = !entry;
    field("date").value = entry?.date ?? dateKey();
    const choices = accounts();
    field("accountId").replaceChildren(new Option("Elegí una cuenta", ""),
      ...choices.map((account) => new Option(account.name, account.id)));
    const id = entry ? entry.accountId : selectedAccount();
    field("accountId").value = choices.some((account) => account.id === id) ? id : "";
    if (entry) {
      field("name").value = entry.name;
      field("amount").value = formatAmount(entry.amount);
      field("currency").value = entry.currency;
      field("kind").value = entry.kind ?? "invested";
      field("institution").value = entry.institution ?? "";
    }
    syncKind();
    dialog.showModal();
  }

  function openExchange(entry) {
    exchangeSource = entry;
    exchangeForm.reset();
    exchangeForm.elements.pesos.value = formatAmount(entry.amount);
    exchangeForm.elements.date.max = dateKey();
    exchangeForm.elements.date.value = dateKey();
    get("investment-exchange-source").textContent = entry.name + " · Disponible " + format(entry.amount, "ARS");
    get("investment-exchange-error").textContent = "";
    exchangeDialog.showModal();
  }

  function renderRows(list, entries, buttonLabel) {
    const rows = [...entries].sort((a, b) => b.date.localeCompare(a.date)).map((entry) => {
      const row = element("li", undefined, "investment-row");
      const description = element("div", undefined, "investment-description");
      const location = entry.kind === "cash" ? "Ahorrado en casa" :
        "Invertido · " + (entry.institution || "Fuera de un banco o billetera");
      description.append(element("strong", entry.name), element("small",
        location + " · " + dateFormat.format(new Date(entry.date))));
      const edit = element("button", buttonLabel);
      edit.type = "button";
      edit.setAttribute("aria-label", buttonLabel + " " + entry.name);
      edit.onclick = () => open(entry);
      const actions = element("div", undefined, "row-actions investment-actions");
      if (entry.currency === "ARS" && entry.accountId === selectedAccount() && entry.amount > 0) {
        const exchange = element("button", "Cambiar a dólares");
        exchange.type = "button";
        exchange.setAttribute("aria-label", "Cambiar a dólares: " + entry.name);
        exchange.onclick = () => openExchange(entry);
        actions.append(exchange);
      }
      actions.append(edit);
      row.append(description, element("strong", format(entry.amount, entry.currency), "investment-value"), actions);
      return row;
    });
    list.replaceChildren(...rows);
  }

  function render() {
    const id = selectedAccount();
    const entries = investmentsForAccount(read(), id);
    const totals = investmentTotals(entries);
    get("investments-ars").textContent = format(totals.ARS, "ARS");
    get("investments-usd").textContent = format(totals.USD, "USD");
    get("investments-account").textContent = accounts().find((account) => account.id === id)?.name ?? "";
    const list = get("investments-list");
    renderRows(list, entries, "Editar");
    if (!entries.length) list.append(element("li", "Esta cuenta todavía no tiene ahorros registrados.", "empty"));
  }

  function renderUnassigned() {
    const known = new Set(accounts().map((account) => account.id));
    const entries = read().filter((entry) => !known.has(entry.accountId));
    get("investments-unassigned").hidden = !entries.length;
    renderRows(get("investments-unassigned-list"), entries, "Asignar");
  }

  get("add-investment").onclick = () => open();
  field("kind").onchange = syncKind;
  get("investment-close").onclick = () => dialog.close();
  get("investment-exchange-close").onclick = () => exchangeDialog.close();
  exchangeForm.onsubmit = (event) => {
    event.preventDefault();
    const error = get("investment-exchange-error");
    const entries = read();
    if (!entries.includes(exchangeSource) || exchangeSource.accountId !== selectedAccount()) {
      error.textContent = "El ahorro cambió. Cerrá el formulario y volvé a abrirlo.";
      return;
    }
    const data = new FormData(exchangeForm);
    const date = data.get("date");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < "1900-01-01" || date > dateKey()) {
      error.textContent = "Ingresá una fecha de cambio válida.";
      return;
    }
    const next = convertToDollars(entries, exchangeSource, {
      pesos: parseAmount(data.get("pesos")), dollars: parseAmount(data.get("dollars")), date, id: crypto.randomUUID(),
    });
    if (!next) {
      error.textContent = "Ingresá los pesos que usaste, hasta el importe disponible, y los dólares que recibiste.";
      return;
    }
    if (write(next)) {
      exchangeDialog.close();
      toast("Cambio a dólares guardado");
    }
  };

  form.onsubmit = (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const name = data.name.trim();
    const institution = data.kind === "invested" ? data.institution ?? "" : "";
    const amount = parseAmount(data.amount);
    if (!name || !Number.isSafeInteger(amount) || amount < 1 || amount > 99999999999 ||
        !accounts().some((account) => account.id === data.accountId) || !Object.hasOwn(currencies, data.currency) ||
        !["cash", "invested"].includes(data.kind) || (institution && !institutions.includes(institution)) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
      get("investment-error").textContent = "Revisá la cuenta, el nombre, el importe, la moneda y la fecha.";
      return;
    }
    const entries = read();
    if (editingId && !entries.some((entry) => entry.id === editingId)) {
      get("investment-error").textContent = "El ahorro cambió. Cerrá el formulario y volvé a abrirlo.";
      return;
    }
    const existing = entries.find((entry) => entry.id === editingId);
    const investment = { ...existing, ...data, id: editingId ?? crypto.randomUUID(), name, amount, institution };
    const next = editingId ? entries.map((entry) => entry.id === editingId ? investment : entry) : [...entries, investment];
    if (write(next)) {
      dialog.close();
      toast("Ahorro guardado");
    }
  };

  get("investment-delete").onclick = () => {
    if (editingId && confirm("¿Eliminar este ahorro?") && write(read().filter((entry) => entry.id !== editingId))) {
      dialog.close();
      toast("Ahorro eliminado");
    }
  };
  return { render, renderUnassigned };
}
