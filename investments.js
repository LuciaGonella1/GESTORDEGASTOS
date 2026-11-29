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

export function connectInvestments({ get, element, toast, dateKey, read, write }) {
  const dialog = get("investment-editor");
  const form = get("investment-form");
  const field = (name) => form.elements.namedItem(name);
  const format = (amount, currency) => currencies[currency].format(amount / 100);
  const dateFormat = new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeZone: "UTC" });
  let editingId = null;

  field("institution").append(...institutions.map((name) => new Option(name, name)));

  function open(entry = null) {
    editingId = entry?.id ?? null;
    form.reset();
    get("investment-error").textContent = "";
    get("investment-editor-title").textContent = entry ? "Editar inversión" : "Agregar inversión";
    get("investment-delete").hidden = !entry;
    field("date").value = entry?.date ?? dateKey();
    if (entry) {
      field("name").value = entry.name;
      field("amount").value = entry.amount / 100;
      field("currency").value = entry.currency;
      field("institution").value = entry.institution;
    }
    dialog.showModal();
  }

  function render() {
    const entries = read();
    const totals = investmentTotals(entries);
    get("investments-ars").textContent = format(totals.ARS, "ARS");
    get("investments-usd").textContent = format(totals.USD, "USD");
    const rows = [...entries].sort((a, b) => b.date.localeCompare(a.date)).map((entry) => {
      const row = element("li", undefined, "investment-row");
      const description = element("div", undefined, "investment-description");
      description.append(element("strong", entry.name), element("small",
        (entry.institution || "Fuera de un banco o billetera") + " · " + dateFormat.format(new Date(entry.date))));
      const edit = element("button", "Editar");
      edit.type = "button";
      edit.setAttribute("aria-label", "Editar " + entry.name);
      edit.onclick = () => open(entry);
      row.append(description, element("strong", format(entry.amount, entry.currency), "investment-value"), edit);
      return row;
    });
    get("investments-list").replaceChildren(...(rows.length ? rows :
      [element("li", "Todavía no registraste inversiones.", "empty")]));
  }

  get("add-investment").onclick = () => open();
  get("investment-close").onclick = () => dialog.close();

  form.onsubmit = (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const name = data.name.trim();
    const amount = Math.round(Number(data.amount) * 100);
    if (!name || !Number.isSafeInteger(amount) || amount < 1 || amount > 99999999999 ||
        !Object.hasOwn(currencies, data.currency) || (data.institution && !institutions.includes(data.institution)) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
      get("investment-error").textContent = "Revisá el nombre, el importe, la moneda y la fecha.";
      return;
    }
    const entries = read();
    if (editingId && !entries.some((entry) => entry.id === editingId)) {
      get("investment-error").textContent = "La inversión cambió. Cerrá el formulario y volvé a abrirla.";
      return;
    }
    const investment = { ...data, id: editingId ?? crypto.randomUUID(), name, amount };
    const next = editingId ? entries.map((entry) => entry.id === editingId ? investment : entry) : [...entries, investment];
    if (write(next)) {
      dialog.close();
      toast("Inversión guardada");
    }
  };

  get("investment-delete").onclick = () => {
    if (editingId && confirm("¿Eliminar esta inversión?") && write(read().filter((entry) => entry.id !== editingId))) {
      dialog.close();
      toast("Inversión eliminada");
    }
  };
  return { render };
}
