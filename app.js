import { expenseSuggestions, connectExpenseSuggestions } from "./expense-suggestions.js";
import { formatAmount, parseAmount } from "./amounts.js";
import { balanceProjection, moneyBalances, spendingAllowance } from "./money-balances.js";
import { connectInvestments, institutions } from "./investments.js";
import { connectHouseholdSharing } from "./household-sharing.js";
import { householdStarter } from "./household-starter.js";
import { connectHousehold } from "./household.js";
import { parseMovements } from "./csv.js";
import { connectCloud } from "./cloud.js";
import { accountId, PRIMARY_ACCOUNT_ID, installmentAmount, dateKey, shiftMonth, occurrences, totals, movementDays, paymentStatus, cardDueDate, reminderEntries } from "./ledger.js";

const get = (id) => document.getElementById(id);
const form = get("form");
const field = (name) => form.elements.namedItem(name);
const storageKey = "balance.movements.v1";
const notificationKey = "balance.last-notice.v1";
const currency = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" });
const fullMonth = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", timeZone: "UTC" });
const money = (cents) => currency.format(cents / 100);

function legacyExamples(today) {
  const sample = (title, type, amount, date, category, method, count = 1, paid = [], note = "") =>
    ({ title, type, amount: amount * 100, date, category, method, count, paid, note });
  const beginning = today.slice(0, 7) + "-01";
  const inDays = (days) => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
  return [
    sample("Sueldo", "income", 980000, beginning, "Trabajo", "Transferencia", 1, [0]),
    sample("Alquiler", "expense", 310000, beginning, "Vivienda", "Transferencia", 1, [0]),
    sample("Notebook", "expense", 480000, shiftMonth(beginning, -1), "Tecnología", "Tarjeta de crédito", 6, [0, 1], "Compra en 6 cuotas mensuales."),
    sample("Internet", "expense", 28350, inDays(2), "Servicios", "Débito"),
    sample("Electricidad", "expense", 36750, inDays(-2), "Servicios", "Transferencia"),
    sample("Supermercado", "expense", 65400, today, "Alimentación", "Débito", 1, [0]),
    sample("Trabajo freelance", "income", 140000, shiftMonth(beginning, 1), "Trabajo", "Transferencia"),
    sample("Sueldo", "income", 960000, shiftMonth(beginning, -1), "Trabajo", "Transferencia", 1, [0]),
    sample("Alquiler", "expense", 300000, shiftMonth(beginning, -1), "Vivienda", "Transferencia", 1, [0]),
  ];
}

function withoutUntouchedExamples(items) {
  const anchor = items.find((item) => item.title === "Supermercado" && item.amount === 6540000 && item.date);
  if (items.length !== 9 || !anchor || !Number.isFinite(Date.parse(anchor.date))) return items;
  const matches = legacyExamples(anchor.date).every((sample) =>
    items.some(({ id, ...item }) => Object.keys(item).length === Object.keys(sample).length &&
      Object.keys(sample).every((key) => JSON.stringify(item[key]) === JSON.stringify(sample[key]))));
  return matches ? [] : items;
}

let records;
const settingsKey = "balance.settings.v2";
const accountPreferenceKey = "balance.last-account.v1";
const primaryAccount = { id: PRIMARY_ACCOUNT_ID, name: "Principal" };
const defaultSettings = {
  cards: [], accounts: [primaryAccount], spendingPlans: {}, householdItems: {}, householdBudgets: {}, investments: [], lead: 7, emailAlerts: false,
};
let accountView = "";
let preferredAccount = "";
try {
  preferredAccount = localStorage.getItem(accountPreferenceKey) ?? "";
} catch {
  preferredAccount = "";
}
let activeView = new URLSearchParams(location.search).has("conectar") ? "settings" : "ledger";
let settings = defaultSettings;
try {
  settings = { ...defaultSettings, ...JSON.parse(localStorage.getItem(settingsKey)) };
} catch {
  settings = defaultSettings;
}
let cloud;
let month = dateKey().slice(0, 7);
let editing = null;
let toastTimer;

function toast(message) {
  clearTimeout(toastTimer);
  get("toast").textContent = message;
  toastTimer = setTimeout(() => { get("toast").textContent = ""; }, 4200);
}

try {
  const saved = localStorage.getItem(storageKey);
  const previous = saved === null ? [] : JSON.parse(saved);
  records = Array.isArray(previous) ? withoutUntouchedExamples(previous) : [];
  if (Array.isArray(previous) && records !== previous) localStorage.setItem(storageKey, JSON.stringify(records));
} catch {
  records ??= [];
  toast("No se pudieron recuperar los datos de este navegador.");
}

function save(nextRecords) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(nextRecords));
    records = nextRecords;
    cloud?.changed();
    render();
    notify();
    return true;
  } catch {
    toast("No se pudo guardar el cambio en este navegador.");
    return false;
  }
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function badge(entry, today) {
  const [style, label] = paymentStatus(entry, today, settings.lead);
  return element("span", label, "badge " + style);
}

function alertEntries(entries, today) {
  return reminderEntries(entries, today, settings.lead);
}

function saveSettings(next, nextRecords = records) {
  try {
    localStorage.setItem(settingsKey, JSON.stringify(next));
    if (nextRecords !== records) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(nextRecords));
      } catch (error) {
        localStorage.setItem(settingsKey, JSON.stringify(settings));
        throw error;
      }
    }
    settings = next;
    records = nextRecords;
  } catch {
    toast("No se pudieron guardar los cambios.");
    return false;
  }
  cloud?.changed();
  render();
  return true;
}

function visibleOccurrences() {
  return occurrences(records, accountView);
}

function accountName(entry) {
  return settings.accounts.find((account) => account.id === accountId(entry))?.name;
}

function rememberAccount(id) {
  preferredAccount = id;
  try {
    localStorage.setItem(accountPreferenceKey, id);
  } catch {
    // The selection still applies for this visit if storage is unavailable.
  }
}

function renderAccounts() {
  accountView = settings.accounts.some((account) => account.id === preferredAccount)
    ? preferredAccount : settings.accounts[0]?.id ?? primaryAccount.id;
  const selector = get("account-view");
  selector.replaceChildren(...settings.accounts.map((account) =>
    new Option(account.name, account.id)));
  selector.value = accountView;
  get("edit-account").hidden = !accountView;
}

function makeAccountEditor(account = null) {
  const accountForm = get("account-form");
  const nameField = accountForm.elements.namedItem("name");
  nameField.value = account?.name ?? "";
  get("account-title").textContent = account ? "Editar cuenta" : "Nueva cuenta";
  get("account-error").textContent = "";
  accountForm.onsubmit = (event) => {
    event.preventDefault();
    const name = nameField.value.trim();
    if (!name || settings.accounts.some((item) => item.id !== account?.id &&
      item.name.toLocaleLowerCase("es-AR") === name.toLocaleLowerCase("es-AR"))) {
      get("account-error").textContent = "Ingresá un nombre distinto para esta cuenta.";
      nameField.focus();
      return;
    }
    const updated = { id: account?.id ?? crypto.randomUUID(), name };
    const accounts = account ? settings.accounts.map((item) => item.id === account.id ? updated : item)
      : [...settings.accounts, updated];
    const previousPreference = preferredAccount;
    preferredAccount = updated.id;
    if (saveSettings({ ...settings, accounts })) {
      rememberAccount(updated.id);
      get("account-editor").close();
      toast(account ? "Cuenta actualizada" : "Cuenta creada");
    } else {
      preferredAccount = previousPreference;
    }
  };
  get("account-editor").showModal();
}

function renderAlerts(entries, today) {
  get("alert-window").textContent = settings.lead ? "Pagos atrasados y de los próximos " + settings.lead + " días." : "Pagos atrasados y de hoy.";
  const alerts = alertEntries(entries, today);
  get("alert-count").textContent = alerts.length;
  get("alert-count").classList.toggle("soon", alerts.length > 0);
  const items = alerts.map((entry) => {
    const row = element("div", undefined, "alert");
    const description = element("div");
    description.append(element("strong", entry.title + (entry.count > 1 ? " · Cuota " + (entry.index + 1) : "")),
      element("small", [shortDate.format(new Date(entry.date)), money(entry.remaining), settings.accounts.length > 1 ? accountName(entry) : ""].filter(Boolean).join(" · ")));
    const actions = element("div", undefined, "row-actions alert-actions");
    actions.append(badge(entry, today), paymentButton(entry));
    row.append(description, actions);
    return row;
  });
  get("alerts").replaceChildren(...(items.length ? items : [element("p", "Estás al día. No hay pagos próximos.", "empty")]));
}

function paymentButton(entry) {
  if (entry.type === "expense" && (!entry.settled || entry.payments.length)) {
    const button = element("button", entry.settled ? "Ver pagos" : "Registrar pago");
    button.onclick = () => openPayment(entry);
    return button;
  }
  const label = entry.settled ? "Reabrir" : entry.type === "income" ? "Marcar cobrado" : "Marcar pagado";
  const button = element("button", label);
  button.onclick = () => {
    const next = records.map((record) => {
      if (record.id !== entry.id) return record;
      const paid = entry.settled ? record.paid.filter((index) => index !== entry.index) : [...record.paid, entry.index];
      const paidDates = { ...record.paidDates };
      if (entry.settled) delete paidDates[entry.index];
      else paidDates[entry.index] = dateKey();
      return { ...record, paid, paidDates };
    });
    if (save(next)) toast("Estado actualizado");
  };
  return button;
}

const paymentForm = get("payment-form");
let paymentSelection = null;

function currentPayment() {
  const record = records.find((item) => item.id === paymentSelection.id);
  return record ? occurrences([record]).find((entry) => entry.index === paymentSelection.index) : undefined;
}

function savePayments(entry, payments) {
  const next = records.map((record) => {
    if (record.id !== entry.id) return record;
    const installmentPayments = { ...record.installmentPayments };
    if (payments.length) installmentPayments[entry.index] = payments;
    else delete installmentPayments[entry.index];
    return { ...record, installmentPayments };
  });
  return save(next);
}

function renderPayment(entry) {
  const amount = paymentForm.elements.namedItem("amount");
  const date = paymentForm.elements.namedItem("date");
  const today = dateKey();
  amount.value = entry.remaining ? formatAmount(entry.remaining) : "";
  date.max = today;
  date.value = today;
  get("payment-title").textContent = entry.count > 1 ? "Pagos de la cuota" : "Pagos del gasto";
  const series = entry.count > 1 ? " · Cuota " + (entry.index + 1) + "/" + entry.count
    : entry.repeat > 1 ? " · Repetición " + (entry.index + 1) + "/" + entry.repeat : "";
  get("payment-entry").textContent = entry.title + series;
  get("payment-summary").textContent = "Abonado " + money(entry.paidAmount) + " · Falta " + money(entry.remaining);
  amount.disabled = entry.settled;
  date.disabled = entry.settled;
  get("payment-fields").hidden = entry.settled;
  get("payment-save").hidden = entry.settled;
  get("payment-error").textContent = "";
  get("payment-history").replaceChildren(...entry.payments.map((payment) => {
    const row = element("li", undefined, "alert");
    const remove = element("button", "Eliminar");
    remove.type = "button";
    remove.setAttribute("aria-label", "Eliminar pago de " + money(payment.amount));
    remove.onclick = () => {
      const current = currentPayment();
      if (current && confirm("¿Eliminar este abono y actualizar el saldo pendiente?") &&
          savePayments(current, current.payments.filter((item) => item.id !== payment.id))) {
        renderPayment(currentPayment());
        toast("Abono eliminado");
      }
    };
    row.append(element("span", payment.date.split("-").reverse().join("/") + " · " + money(payment.amount)), remove);
    return row;
  }));
}

function openPayment(entry) {
  paymentSelection = { id: entry.id, index: entry.index };
  renderPayment(entry);
  get("payment-editor").showModal();
}

get("payment-close").onclick = () => get("payment-editor").close();
paymentForm.onsubmit = (event) => {
  event.preventDefault();
  const entry = currentPayment();
  if (!entry || entry.settled) return;
  const data = new FormData(paymentForm);
  const amount = parseAmount(data.get("amount"));
  const date = data.get("date");
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > entry.remaining ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < "1900-01-01" || date > dateKey()) {
    get("payment-error").textContent = "Ingresá un importe hasta el saldo pendiente y una fecha válida.";
    return;
  }
  if (savePayments(entry, [...entry.payments, { id: crypto.randomUUID(), date, amount }])) {
    get("payment-editor").close();
    const completion = entry.count > 1 ? "Cuota pagada" : "Gasto pagado";
    toast(amount === entry.remaining ? completion : "Pago parcial registrado");
  }
};

function renderRows(entries, today) {
  const current = month === today.slice(0, 7);
  get("movement-period-field").hidden = !current;
  const period = current ? get("movement-period").value : "month";
  const days = movementDays(entries, month, today).filter(({ date }) =>
    period === "month" || (period === "today" ? date === today : date < today));
  const filter = get("filter").value;
  const showSpent = filter === "all" || filter === "expense";
  const total = days.reduce((count, day) => count + day.movements.length, 0);
  let visible = 0;
  const rows = days.flatMap((day) => {
    const movements = day.movements.filter(({ entry, settled }) =>
      filter === "all" || entry.type === filter || (filter === "pending" && !settled));
    if (!movements.length && !(showSpent && day.date === today)) return [];
    visible += movements.length;
    const heading = element("tr", undefined, "movement-day");
    const cell = element("td");
    cell.colSpan = 5;
    const summary = element("div", undefined, "movement-day-summary");
    const date = shortDate.format(new Date(day.date));
    summary.append(element("strong", day.date === today ? "Hoy · " + date : date));
    if (showSpent && day.date <= today) summary.append(element("span", "Gastado " + money(day.spent)));
    cell.append(summary);
    heading.append(cell);
    return [accessibleRow(heading), ...movements.map((movement) => renderMovement(movement, date, today))];
  });
  get("count").textContent = filter === "all" ? total : visible + " de " + total;
  if (!visible) {
    const row = element("tr");
    const cell = element("td", records.length ? "No hay movimientos para esta selección." : "Agregá tu primer gasto o ingreso, o importá un CSV.", "empty");
    cell.colSpan = 5;
    row.append(cell);
    rows.push(accessibleRow(row));
  }
  get("rows").replaceChildren(...rows);
}

function renderMovement({ entry, amount, settled }, date, today) {
  const row = element("tr");
  const description = element("td", undefined, "movement-name");
  const isTransfer = entry.type === "transfer";
  const subtitle = isTransfer ? [
    [accountName(entry), entry.fromInstitution].filter(Boolean).join(" · "),
    [accountName({ accountId: entry.toAccountId }), entry.toInstitution].filter(Boolean).join(" · "),
  ].join(" → ")
    : [entry.category, entry.method, entry.institution, entry.card?.name, entry.count > 1 ? "Cuota " + (entry.index + 1) + "/" + entry.count : "", entry.repeat > 1 ? "Repetición " + (entry.index + 1) + "/" + entry.repeat : ""].filter(Boolean).join(" · ");
  description.append(element("strong", entry.title), element("small", subtitle));
  if (settled && entry.type === "expense" && amount < entry.amount) description.append(element("small", "Abono"));
  if (entry.note) description.append(element("small", entry.note));
  const status = element("td", undefined, "movement-status");
  status.append(badge(settled === entry.settled ? entry : { ...entry, settled }, today));
  if (!isTransfer && entry.payments.length && !settled) {
    status.append(element("small", "Falta " + money(entry.remaining)));
  }
  const actions = element("td", undefined, "movement-actions");
  const buttons = element("div", undefined, "row-actions");
  const edit = element("button", "Editar");
  edit.onclick = () => {
    const record = records.find((item) => item.id === entry.id);
    if (isTransfer) openTransfer(record);
    else openEditor(record);
  };
  if (!isTransfer) {
    const payment = paymentButton(entry);
    if (settled && !entry.settled) payment.textContent = "Ver pagos";
    buttons.append(payment);
  }
  buttons.append(edit);
  actions.append(buttons);
  const direction = isTransfer ? Math.sign(entry.transferDelta) : entry.type === "income" ? 1 : -1;
  const sign = direction > 0 ? "+" : direction < 0 ? "−" : "";
  row.append(description, element("td", date, "movement-date"), status,
    element("td", sign + money(amount), direction > 0 ? "movement-amount positive" : "movement-amount"), actions);
  return accessibleRow(row);
}

function accessibleRow(row) {
  row.setAttribute("role", "row");
  for (const cell of row.cells) cell.setAttribute("role", "cell");
  return row;
}

function renderSpending(projection, today, current) {
  get("spending-plan").hidden = !projection.days;
  if (!projection.days) return;

  if (month !== current) {
    get("spending-title").textContent = "Para gastar por día";
    get("spending-daily").textContent = money(projection.daily);
    get("spending-period").textContent = projection.days + " días del mes elegido";
    return;
  }

  const account = accountView;
  const stored = settings.spendingPlans[account]?.[month];
  let plan = stored;
  if (!stored || stored.start > today) {
    plan = { start: today, balance: Math.max(0, projection.balance), includesCash: true };
  } else if (!stored.includesCash) {
    plan = { ...stored, balance: Math.max(0, stored.balance + projection.cash), includesCash: true };
  }
  const savePlan = stored ? stored.start <= today && !stored.includesCash : plan.balance > 0;
  if (savePlan && activeView === "ledger") {
    const state = settings;
    const period = month;
    queueMicrotask(() => {
      if (settings !== state || accountView !== account || month !== period) return;
      saveSettings({
        ...state,
        spendingPlans: { ...state.spendingPlans, [account]: { ...state.spendingPlans[account], [period]: plan } },
      });
    });
  }
  const allowance = spendingAllowance(plan, projection, today);
  get("spending-title").textContent = "Para gastar hoy";
  get("spending-daily").textContent = money(allowance.available);
  get("spending-period").textContent = money(allowance.daily) + " por día · Lo que no usás se suma al día siguiente";
}

function render() {
  const today = dateKey();
  const current = today.slice(0, 7);
  renderAccounts();
  renderNavigation();
  const entries = visibleOccurrences();
  const { income, expense } = totals(entries, month);
  const projection = balanceProjection({ institutions, entries, account: accountView, today, month });
  get("month").textContent = fullMonth.format(new Date(month + "-01"));
  get("period-label").textContent = month === current ? "Mes actual" : month < current ? "Historial" : "Proyección";
  get("income").textContent = money(income);
  get("expenses").textContent = money(expense);
  get("balance-label").textContent = projection.days ? "Saldo previsto" : "Saldo al cierre";
  get("balance").textContent = money(projection.balance);
  renderSpending(projection, today, current);
  renderAlerts(entries, today);
  renderRows(entries, today);
  if (activeView === "ledger") {
    const balances = moneyBalances({ institutions, entries, account: accountView, today });
    get("available-bank").textContent = money(balances.bank);
    get("available-cash").textContent = money(balances.cash);
  }
  renderSettings();
}

for (const name of ["institution", "receivedInstitution"]) {
  field(name).append(...institutions.map((institution) => new Option(institution, institution)));
}

function syncForm() {
  const supportsInstallments = field("type").value === "expense" && field("method").value === "Tarjeta de crédito";
  for (const [label, name, show] of [
    ["installments", "count", supportsInstallments],
    ["card-label", "cardId", supportsInstallments],
    ["recurrence-label", "repeat", !supportsInstallments],
  ]) {
    get(label).hidden = !show;
    field(name).disabled = !show;
  }
  const card = supportsInstallments ? selectedCard() : null;
  const income = field("type").value === "income";
  const canAddIncome = !income && !editing;
  const withIncome = canAddIncome && field("withIncome").checked;
  get("add-received-income").hidden = !canAddIncome;
  field("withIncome").disabled = !canAddIncome;
  get("received-income-fields").hidden = !withIncome;
  get("received-income-fields").disabled = !withIncome;
  const receivedByTransfer = field("receivedMethod").value === "Transferencia";
  get("received-institution-field").hidden = !receivedByTransfer;
  field("receivedInstitution").disabled = !receivedByTransfer;
  field("receivedAmount").placeholder = field("amount").value;
  get("save-movement").textContent = withIncome ? "Guardar gasto e ingreso" : "Guardar";
  const incomeFields = get("income-method-fields");
  const methodLabel = get("movement-method");
  const institutionLabel = get("income-institution");
  const expenseSlot = get("expense-method-slot");
  incomeFields.hidden = !income;
  if (income && methodLabel.parentElement !== incomeFields) incomeFields.prepend(methodLabel, institutionLabel);
  if (!income && methodLabel.previousElementSibling !== expenseSlot) expenseSlot.after(methodLabel, institutionLabel);
  methodLabel.firstChild.textContent = income ? "Medio de cobro" : "Medio de pago";
  const showInstitution = income ? field("method").value === "Transferencia" : field("method").value !== "Efectivo";
  institutionLabel.firstChild.textContent = income ? "Banco o billetera de destino" : "Banco o billetera de pago";
  institutionLabel.hidden = !showInstitution;
  field("institution").disabled = !showInstitution;
  if (!editing) get("form-title").textContent = income ? "Agregar ingreso" : "Agregar gasto";
  field("title").placeholder = !editing && !income ? "Escribí o buscá un gasto" : "";
  field("date").parentElement.firstChild.textContent = card ? "Fecha de compra" : income ? "Fecha de cobro" : "Vencimiento";
  get("settled-text").textContent = income ? "Ya lo cobré" : "Ya lo pagué";
  const count = supportsInstallments ? Number(field("count").value) : 1;
  const repeat = supportsInstallments ? 1 : Number(field("repeat").value);
  const hasPaymentHistory = Object.keys(editing?.installmentPayments ?? {}).length > 0;
  get("settled-label").hidden = count > 1 || repeat > 1 || hasPaymentHistory;
  field("settled").disabled = hasPaymentHistory;
  const quote = [];
  const cents = parseAmount(field("amount").value);
  if (card && field("date").value && Number(field("date").value.slice(0, 4)) >= 1900 &&
      Number(field("date").value.slice(0, 4)) <= 9900) {
    quote.push("Primer vencimiento " + shortDate.format(new Date(cardDueDate(field("date").value, card.closing, card.due))));
  }
  if (count > 1 && count <= 60 && cents >= count) {
    const base = Math.floor(cents / count);
    quote.push(count + " cuotas mensuales de " + (cents % count ? money(base) + " a " + money(base + 1) : money(base)));
  }
  if (repeat > 1) quote.push(repeat + " movimientos mensuales por el monto indicado");
  get("quote").textContent = quote.join(" · ");
  get("series-help").textContent = editing && (editing.count > 1 || editing.repeat > 1) ? "La edición se aplica a toda la serie. Podés cambiar el estado de cada vencimiento en la tabla." : "";
}

function selectedCard() {
  const id = field("cardId").value;
  if (id === "saved") return editing.card;
  return settings.cards.find((card) => card.id === id);
}

connectExpenseSuggestions({
  input: field("title"),
  list: get("expense-suggestions"),
  read: (query) => !editing && field("type").value === "expense"
    ? expenseSuggestions(records, field("accountId").value, query) : [],
});

function openEditor(record, type = "expense") {
  editing = record ?? null;
  form.reset();
  field("type").value = type;
  get("movement-options").open = Boolean(editing?.card || editing?.count > 1 || editing?.repeat > 1);
  get("form-title").textContent = editing ? "Editar movimiento" : "Nuevo movimiento";
  get("form-error").textContent = "";
  get("remove").hidden = !editing;
  field("accountId").replaceChildren(...settings.accounts.map((account) => new Option(account.name, account.id)));
  field("accountId").value = editing ? accountId(editing) : accountView || primaryAccount.id;
  get("movement-account").hidden = settings.accounts.length < 2;
  const manual = new Option("Ingresar vencimiento manualmente", "");
  field("cardId").replaceChildren(manual, ...settings.cards.map((card) => new Option(card.name, card.id)));
  if (editing?.card) {
    field("cardId").append(new Option(editing.card.name + " · condiciones guardadas", "saved"));
    field("cardId").value = "saved";
  }
  field("date").value = month === dateKey().slice(0, 7) ? dateKey() : month + "-01";
  field("receivedDate").max = dateKey();
  field("receivedDate").value = dateKey();
  if (editing) {
    for (const name of ["title", "type", "category", "method", "note", "date", "count"]) field(name).value = editing[name];
    field("amount").value = formatAmount(editing.amount);
    field("institution").value = editing.institution ?? "";
    field("repeat").value = editing.repeat ?? 1;
    field("settled").checked = editing.paid.includes(0);
  }
  syncForm();
  get("editor").showModal();
}

form.addEventListener("input", syncForm);
form.addEventListener("change", syncForm);
field("withIncome").addEventListener("change", () => {
  if (field("withIncome").checked && !field("receivedInstitution").value) {
    field("receivedInstitution").value = field("institution").value;
  }
});
form.addEventListener("invalid", (event) => {
  if (event.target.closest("#movement-options")) get("movement-options").open = true;
}, true);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const { withIncome, receivedAmount, receivedDate, receivedMethod, receivedInstitution, ...data } =
    Object.fromEntries(new FormData(form));
  const count = Number(data.count ?? 1);
  const repeat = Number(data.repeat ?? 1);
  const card = data.cardId ? selectedCard() : null;
  const amount = parseAmount(data.amount);
  const title = data.title.trim();
  if (!title || !Number.isSafeInteger(amount) || amount < count || !/^\d{4}-\d{2}-\d{2}$/.test(data.date) || Number(data.date.slice(0, 4)) < 1900 || Number(data.date.slice(0, 4)) > 9900) {
    get("form-error").textContent = "Ingresá un concepto, una fecha válida y al menos un centavo por cuota. Podés usar el formato 20.000,50.";
    return;
  }
  const installmentPayments = editing?.installmentPayments;
  const length = Math.max(count, repeat);
  const invalidPayments = Object.entries(installmentPayments ?? {}).some(([index, payments]) =>
    data.type !== "expense" || Number(index) >= length ||
    payments.reduce((sum, payment) => sum + payment.amount, 0) > installmentAmount(amount, count, Number(index)));
  if (invalidPayments) {
    get("form-error").textContent = "El cambio es incompatible con los pagos registrados. Revisá el importe, el tipo y la cantidad de vencimientos.";
    return;
  }
  const paid = length === 1 ? (data.settled ? [0] : []) : (editing?.paid ?? []).filter((index) => index < length);
  const record = { ...data, id: editing?.id ?? crypto.randomUUID(), title, count, repeat: repeat > 1 ? repeat : undefined, card, amount, paid, installmentPayments };
  delete record.cardId;
  delete record.settled;
  const paidDates = Object.fromEntries(Object.entries(editing?.paidDates ?? {}).filter(([index]) => paid.includes(Number(index))));
  if (length === 1 && paid.length && !editing?.paid.includes(0)) paidDates[0] = record.date;
  if (Object.keys(paidDates).length) record.paidDates = paidDates;
  if ((record.type === "income" ? record.method !== "Transferencia" : record.method === "Efectivo") ||
      !institutions.includes(record.institution)) {
    delete record.institution;
  }
  if (record.type === "expense" && editing?.householdItemId) {
    record.householdItemId = editing.householdItemId;
    record.householdListId = editing.householdListId;
  }
  let received;
  if (withIncome) {
    const incomeAmount = receivedAmount.trim() ? parseAmount(receivedAmount) : amount;
    const transfer = receivedMethod === "Transferencia";
    if (!Number.isSafeInteger(incomeAmount) || incomeAmount < 1 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(receivedDate) || receivedDate < "1900-01-01" || receivedDate > dateKey() ||
        (transfer ? !institutions.includes(receivedInstitution) : receivedMethod !== "Efectivo")) {
      get("form-error").textContent = "Revisá el monto recibido, la fecha de cobro y el banco de destino.";
      return;
    }
    received = {
      id: crypto.randomUUID(), type: "income", accountId: record.accountId,
      title: ("Ingreso para " + title).slice(0, 100), amount: incomeAmount, date: receivedDate,
      method: receivedMethod, count: 1, paid: [0],
    };
    if (transfer) {
      received.institution = receivedInstitution;
      if (record.method === "Transferencia" && !record.institution) record.institution = receivedInstitution;
    }
  }
  const next = editing ? records.map((item) => item.id === editing.id ? record : item) : [...records, record];
  if (received) next.push(received);
  if (save(next)) {
    if (accountView) rememberAccount(record.accountId);
    if (!editing || record.date !== editing.date || record.card !== (editing.card ?? null)) {
      month = occurrences([record])[0].date.slice(0, 7);
    }
    get("filter").value = "all";
    render();
    get("editor").close();
    toast(received ? "Gasto e ingreso guardados" : "Movimiento guardado");
  }
});

get("remove").onclick = () => {
  if (confirm((editing.count > 1 || editing.repeat > 1) ? "¿Eliminar el movimiento y todas sus repeticiones o cuotas?" : "¿Eliminar este movimiento?") &&
      save(records.filter((record) => record.id !== editing.id))) {
    get("editor").close();
    toast("Movimiento eliminado");
  }
};

function notify(force = false) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const today = dateKey();
  const alerts = alertEntries(visibleOccurrences(), today);
  if (!alerts.length) return;
  try {
    if (!force && localStorage.getItem(notificationKey) === today) return;
    new Notification("Balance · Vencimientos", {
      body: "Tenés " + alerts.length + (alerts.length === 1 ? " pago por revisar." : " pagos por revisar."),
      tag: "balance-payments",
    });
    localStorage.setItem(notificationKey, today);
  } catch {
    if (force) toast("Este dispositivo solo admite los avisos dentro de la aplicación.");
  }
}

get("notifications").onclick = async () => {
  if (!("Notification" in window)) {
    toast("Este navegador no admite avisos del sistema.");
    return;
  }
  try {
    const permission = await Notification.requestPermission();
    toast(permission === "granted" ? "Avisos habilitados mientras la aplicación esté abierta." : "Permiso de avisos sin habilitar.");
    if (permission === "granted") notify(true);
  } catch {
    toast("No se pudo solicitar permiso de notificaciones.");
  }
};

get("account-view").onchange = ({ target }) => {
  rememberAccount(target.value);
  if (activeView !== "investments") activeView = "ledger";
  render();
};
get("add-account").onclick = () => makeAccountEditor();
get("edit-account").onclick = () => makeAccountEditor(settings.accounts.find((account) => account.id === accountView));
get("account-close").onclick = () => get("account-editor").close();
get("add").onclick = () => openEditor();
get("add-income").onclick = () => openEditor(null, "income");
const mobileSidebar = window.matchMedia("(max-width: 760px)");
const views = {
  ledger: { panel: "ledger-view", button: "open-ledger", title: "ledger-title" },
  household: { panel: "household-view", button: "open-household", title: "household-title" },
  investments: { panel: "investments-view", button: "open-investments", title: "investments-title" },
  settings: { panel: "ajustes", button: "open-settings", title: "settings-title" },
};
function localHousehold(id) {
  return {
    items: settings.householdItems[id] ?? (settings.householdStarterCleared ? [] : householdStarter),
    budgets: settings.householdBudgets[id] ?? {},
  };
}

const sharing = connectHouseholdSharing({
  get, element, toast,
  call: (...args) => cloud.household(...args),
  readLocal: () => localHousehold(accountView),
  changed: () => { if (activeView === "household") renderNavigation(); },
});

function householdData(id) {
  const shared = sharing.list();
  return { ...(shared?.state ?? localHousehold(id)), version: shared?.revision ?? null };
}

async function writeHousehold(id, next, version, nextRecords = records) {
  if (!sharing.canWrite() || version !== householdData(id).version) {
    toast("Actualizá la lista y volvé a abrir el formulario.");
    return false;
  }
  if (version) {
    const priorRecords = records;
    if (!await sharing.save(next, version)) return false;
    if (nextRecords !== priorRecords && (records !== priorRecords || !save(nextRecords))) {
      toast("La lista se actualizó, pero el gasto no se guardó. Abrí Vincular gasto para reintentar.");
      return false;
    }
    return true;
  }
  return saveSettings({
    ...settings,
    householdItems: { ...settings.householdItems, [id]: next.items },
    householdBudgets: { ...settings.householdBudgets, [id]: next.budgets },
  }, nextRecords);
}

const household = connectHousehold({
  get, element, money, toast,
  read: householdData,
  write: writeHousehold,
  purchase: openHouseholdPurchase,
  linked: (id) => records.some((record) => isHouseholdExpenseLinked(record, id, accountView)),
});

function householdListId(id) {
  return sharing.list()?.id ?? id;
}

function isHouseholdExpenseLinked(record, itemId, account) {
  return record.householdItemId === itemId && (record.householdListId === householdListId(account) ||
    (sharing.list()?.is_owner && record.householdListId === account));
}

const purchaseForm = get("household-purchase-form");
const purchaseField = (name) => purchaseForm.elements.namedItem(name);
let purchaseSelection;
let purchaseSaving = false;

function syncPurchase() {
  const link = purchaseField("mode").value === "link";
  get("household-link-field").hidden = !link;
  purchaseField("expense").disabled = !link;
  purchaseField("expense").required = link;
  get("household-new-fields").hidden = link;
  for (const key of ["account", "amount", "date", "count", "card"]) purchaseField(key).disabled = link;
  get("household-purchase-date").textContent = Number(purchaseField("count").value) > 1 && !purchaseField("card").value
    ? "Primer vencimiento" : "Fecha de compra";
}

function openHouseholdPurchase(id, item, version) {
  purchaseSelection = { id, item, version, listId: householdListId(id) };
  purchaseForm.reset();
  get("household-purchase-name").textContent = item.name;
  get("household-purchase-error").textContent = "";
  purchaseField("account").replaceChildren(...settings.accounts.map((account) => new Option(account.name, account.id)));
  purchaseField("account").value = id;
  purchaseField("card").replaceChildren(new Option("Sin tarjeta configurada", ""),
    ...settings.cards.map((card) => new Option(card.name, card.id)));
  const expenses = records.filter((record) => record.type === "expense" && !record.householdItemId)
    .sort((left, right) => right.date.localeCompare(left.date));
  purchaseField("expense").replaceChildren(new Option(expenses.length ? "Elegí un gasto" : "No hay gastos sin vincular", ""),
    ...expenses.map((record) => new Option(
      [record.date, record.title, money(record.amount), accountName(record)].filter(Boolean).join(" · "), record.id)));
  purchaseField("mode").options[1].disabled = !expenses.length;
  purchaseField("mode").value = item.status === "owned" && expenses.length ? "link" : "new";
  purchaseField("amount").value = item.price === null ? "" : formatAmount(item.price);
  purchaseField("date").value = dateKey();
  syncPurchase();
  get("household-purchase-editor").showModal();
}

get("household-purchase-close").onclick = () => get("household-purchase-editor").close();
purchaseForm.onchange = syncPurchase;
purchaseForm.onsubmit = async (event) => {
  event.preventDefault();
  if (purchaseSaving) return;
  const { id, item, version, listId } = purchaseSelection;
  const { items, budgets } = householdData(id);
  const error = get("household-purchase-error");
  error.textContent = "";
  if (!items.some((entry) => entry.id === item.id) || householdListId(id) !== listId ||
      records.some((record) => isHouseholdExpenseLinked(record, item.id, id))) {
    error.textContent = "Este artículo cambió o ya tiene un gasto vinculado. Volvé a abrir la lista.";
    return;
  }

  const data = Object.fromEntries(new FormData(purchaseForm));
  const association = { householdItemId: item.id, householdListId: listId };
  let expense;
  let nextRecords;
  if (data.mode === "link") {
    expense = records.find((record) => record.id === data.expense && record.type === "expense" && !record.householdItemId);
    if (!expense) {
      error.textContent = "Elegí un gasto que todavía no esté vinculado.";
      return;
    }
    nextRecords = records.map((record) => record.id === expense.id ? { ...record, ...association } : record);
  } else {
    const amount = parseAmount(data.amount);
    const count = Number(data.count);
    const card = settings.cards.find((entry) => entry.id === data.card) ?? null;
    if (!Number.isSafeInteger(amount) || !Number.isInteger(count) || count < 1 || count > 60 ||
        amount < count || amount > 99999999999 || !settings.accounts.some((account) => account.id === data.account) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
      error.textContent = "Revisá la cuenta, la fecha y el importe. Cada cuota debe ser de al menos un centavo.";
      return;
    }
    expense = {
      id: crypto.randomUUID(), type: "expense", title: item.name, category: item.section,
      accountId: data.account, amount, date: data.date, count, card,
      method: card || count > 1 ? "Tarjeta de crédito" : "", note: "",
      paid: count === 1 && !card ? [0] : [], ...association,
    };
    nextRecords = [...records, expense];
  }
  purchaseSaving = true;
  const submit = purchaseForm.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const nextItems = items.map((entry) => entry.id === item.id ? { ...entry, status: "owned", price: expense.amount } : entry);
    if (await writeHousehold(id, { items: nextItems, budgets }, version, nextRecords)) {
      get("household-purchase-editor").close();
      toast(data.mode === "link" ? "Compra y gasto vinculados" : "Compra guardada en la lista y el Gestor");
    } else error.textContent = "Revisá la lista antes de reintentar.";
  } finally {
    purchaseSaving = false;
    submit.disabled = false;
  }
};

const investments = connectInvestments({
  get, element, toast, dateKey,
  accounts: () => settings.accounts,
  selectedAccount: () => accountView,
  read: () => settings.investments,
  write: (entries) => saveSettings({ ...settings, investments: entries }),
});

function renderNavigation() {
  const account = settings.accounts.find((item) => item.id === accountView);
  const hasHousehold = account?.name.trim().toLocaleLowerCase("es-AR") === "hogar";
  get("open-household").hidden = !hasHousehold;
  if (activeView === "household" && !hasHousehold) activeView = "ledger";
  for (const [view, { panel, button }] of Object.entries(views)) {
    get(panel).hidden = activeView !== view;
    if (activeView === view) get(button).setAttribute("aria-current", "page");
    else get(button).removeAttribute("aria-current");
  }
  if (activeView === "investments") investments.render();
  if (activeView === "settings") investments.renderUnassigned();
  if (activeView === "household") {
    sharing.render();
    household.render(accountView);
  }
}

function setSidebar(open, focusMenu = false) {
  const show = open && mobileSidebar.matches;
  get("sidebar").classList.toggle("sidebar-open", show);
  get("sidebar-backdrop").classList.toggle("sidebar-open", show);
  get("toggle-sidebar").setAttribute("aria-expanded", String(show));
  get("inicio").inert = show;
  if (focusMenu) get(show ? "close-sidebar" : "toggle-sidebar").focus();
}
get("toggle-sidebar").onclick = () => setSidebar(get("toggle-sidebar").getAttribute("aria-expanded") !== "true", true);
get("close-sidebar").onclick = () => setSidebar(false, true);
get("sidebar-backdrop").onclick = () => setSidebar(false, true);
mobileSidebar.addEventListener("change", () => setSidebar(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !document.querySelector("dialog[open]") &&
      get("toggle-sidebar").getAttribute("aria-expanded") === "true") setSidebar(false, true);
});
for (const [view, { button, title }] of Object.entries(views)) {
  get(button).onclick = () => {
    activeView = view;
    setSidebar(false);
    renderNavigation();
    if (view === "ledger") render();
    if (view === "household") void sharing.refresh();
    get(title).focus();
  };
}
function openDeviceSync() {
  activeView = "settings";
  setSidebar(false);
  renderNavigation();
  get("cloud-title").focus();
}
get("open-device-sync").onclick = openDeviceSync;
get("sidebar-connect").onclick = openDeviceSync;
get("close").onclick = () => get("editor").close();
get("prev").onclick = () => { month = shiftMonth(month + "-01", -1).slice(0, 7); render(); };
get("next").onclick = () => { month = shiftMonth(month + "-01", 1).slice(0, 7); render(); };
get("today").onclick = () => {
  month = dateKey().slice(0, 7);
  get("movement-period").value = "today";
  render();
};
get("movement-period").onchange = render;
get("filter").onchange = render;
window.addEventListener("focus", () => {
  render();
  notify();
  if (activeView === "household" && !document.querySelector("dialog[open]")) void sharing.refresh();
});
setInterval(() => { render(); notify(); }, 60000);
setInterval(() => {
  if (activeView === "household" && document.visibilityState === "visible" &&
      !document.querySelector("dialog[open]")) void sharing.refresh();
}, 15000);
let activeCard = null;
const cardForm = get("card-form");
function editCard(card = null) {
  activeCard = card;
  cardForm.reset();
  get("card-title").textContent = card ? "Editar tarjeta" : "Nueva tarjeta";
  get("card-delete").hidden = !card;
  if (card) for (const key of ["name", "closing", "due"]) cardForm.elements.namedItem(key).value = card[key];
  get("card-editor").showModal();
}

function renderSettings() {
  get("lead").value = settings.lead;
  get("email-alerts").checked = settings.emailAlerts;
  const cards = settings.cards.map((card) => {
    const row = element("div", undefined, "alert");
    const text = element("div");
    text.append(element("strong", card.name), element("small", "Cierra el " + card.closing + " · Vence el " + card.due));
    const edit = element("button", "Editar");
    edit.onclick = () => editCard(card);
    row.append(text, edit);
    return row;
  });
  get("cards").replaceChildren(...(cards.length ? cards : [element("p", "Todavía no agregaste tarjetas.")]));
}

get("lead").onchange = ({ target }) => {
  if (!target.value || !target.reportValidity()) { target.value = settings.lead; return; }
  if (saveSettings({ ...settings, lead: Number(target.value) })) notify();
};
get("email-alerts").onchange = ({ target }) => {
  if (!saveSettings({ ...settings, emailAlerts: target.checked })) target.checked = settings.emailAlerts;
};
get("add-card").onclick = () => editCard();
get("card-close").onclick = () => get("card-editor").close();
get("card-delete").onclick = () => {
  if (confirm("¿Eliminar esta tarjeta? Las compras cargadas conservan su calendario.") &&
      saveSettings({ ...settings, cards: settings.cards.filter((card) => card.id !== activeCard.id) })) get("card-editor").close();
};
cardForm.onsubmit = (event) => {
  event.preventDefault();
  const data = new FormData(cardForm);
  const name = data.get("name").trim();
  if (!name) { toast("Ingresá un nombre para la tarjeta."); return; }
  const card = { id: activeCard?.id ?? crypto.randomUUID(), name, closing: Number(data.get("closing")), due: Number(data.get("due")) };
  const cards = activeCard ? settings.cards.map((item) => item.id === card.id ? card : item) : [...settings.cards, card];
  if (saveSettings({ ...settings, cards })) get("card-editor").close();
};

const transferForm = get("transfer-form");
const transferField = (name) => transferForm.elements.namedItem(name);
let editingTransfer = null;

const transferLocations = ["Efectivo", ...institutions];
for (const key of ["fromInstitution", "toInstitution"]) {
  transferField(key).append(...transferLocations.map((name) => new Option(name, name)));
}

function openTransfer(record = null) {
  editingTransfer = record;
  transferForm.reset();
  get("transfer-title").textContent = record ? "Editar transferencia" : "Registrar transferencia";
  get("transfer-error").textContent = "";
  get("delete-transfer").hidden = !record;
  for (const field of ["accountId", "toAccountId"]) {
    transferField(field).replaceChildren(...settings.accounts.map((account) => new Option(account.name, account.id)));
  }
  transferField("accountId").value = record?.accountId ?? (accountView || primaryAccount.id);
  transferField("toAccountId").value = record?.toAccountId ??
    (settings.accounts.find((account) => account.id !== transferField("accountId").value)?.id ?? transferField("accountId").value);
  transferField("fromInstitution").value = record?.fromInstitution ?? "";
  transferField("toInstitution").value = record?.toInstitution ?? "";
  transferField("amount").value = record ? formatAmount(record.amount) : "";
  transferField("date").value = record?.date ?? (month === dateKey().slice(0, 7) ? dateKey() : month + "-01");
  transferField("note").value = record?.note ?? "";
  get("transfer-editor").showModal();
}

get("open-transfer").onclick = () => openTransfer();
get("transfer-close").onclick = () => get("transfer-editor").close();
transferForm.oninput = () => { get("transfer-error").textContent = ""; };
transferForm.onsubmit = (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(transferForm));
  const validAccount = (id) => settings.accounts.some((account) => account.id === id);
  if (!validAccount(data.accountId) || !validAccount(data.toAccountId) ||
      [data.fromInstitution, data.toInstitution].some((name) => name && !transferLocations.includes(name))) {
    get("transfer-error").textContent = "Revisá las cuentas y el origen o destino del dinero.";
    return;
  }
  if (data.accountId === data.toAccountId &&
      (!data.fromInstitution || !data.toInstitution || data.fromInstitution === data.toInstitution)) {
    get("transfer-error").textContent = "Para transferir dentro de una cuenta, elegí un origen y un destino distintos.";
    return;
  }
  const amount = parseAmount(data.amount);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 99999999999 || !/^\d{4}-\d{2}-\d{2}$/.test(data.date) || Number(data.date.slice(0, 4)) < 1900 ||
      Number(data.date.slice(0, 4)) > 9900) {
    get("transfer-error").textContent = "Ingresá un monto positivo y una fecha válida.";
    return;
  }
  const record = { ...data, id: editingTransfer?.id ?? crypto.randomUUID(), type: "transfer", title: "Transferencia", amount };
  const next = editingTransfer ? records.map((item) => item.id === record.id ? record : item) : [...records, record];
  if (save(next)) {
    if (accountView && accountView !== record.accountId && accountView !== record.toAccountId) {
      rememberAccount(record.accountId);
    }
    month = record.date.slice(0, 7);
    get("filter").value = "all";
    render();
    get("transfer-editor").close();
    toast("Transferencia guardada");
  }
};
get("delete-transfer").onclick = () => {
  if (confirm("¿Eliminar esta transferencia?") &&
      save(records.filter((record) => record.id !== editingTransfer.id))) {
    get("transfer-editor").close();
    toast("Transferencia eliminada");
  }
};

let importRequest = 0;
let draftImport = [];
const importForm = get("import-form");
get("open-import").onclick = () => {
  importForm.reset();
  const select = get("import-account");
  select.replaceChildren(...settings.accounts.map((account) => new Option(account.name, account.id)));
  select.value = accountView || primaryAccount.id;
  draftImport = [];
  get("import-summary").textContent = "";
  get("import-preview").replaceChildren();
  get("import-save").disabled = true;
  get("import-editor").showModal();
};
get("import-close").onclick = () => get("import-editor").close();
get("import-editor").addEventListener("close", () => { importRequest++; });
get("import-file").onchange = async ({ target }) => {
  const request = ++importRequest;
  draftImport = [];
  get("import-preview").replaceChildren();
  get("import-save").disabled = true;
  const [file] = target.files;
  get("import-summary").textContent = "";
  if (!file) return;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error("El CSV debe pesar menos de 2 MB.");
    const result = parseMovements(await file.text());
    if (request !== importRequest) return;
    if (result.errors.length) {
      get("import-summary").textContent = result.errors.length + " registros con errores. Corregí el archivo y volvé a cargarlo.";
      get("import-preview").replaceChildren(...result.errors.slice(0, 8).map((message) => element("li", message)));
      return;
    }
    draftImport = result.movements;
    const incomes = draftImport.filter((movement) => movement.type === "income");
    get("import-summary").textContent = draftImport.length + " movimientos listos · " + incomes.length +
      " ingresos · " + (draftImport.length - incomes.length) + " gastos";
    get("import-preview").replaceChildren(...draftImport.slice(0, 5).map((movement) =>
      element("li", movement.date + " · " + movement.title + " · " +
        (movement.type === "income" ? "+" : "−") + money(movement.amount))));
    get("import-save").disabled = false;
  } catch (error) {
    if (request === importRequest) get("import-summary").textContent = error.message;
  }
};

importForm.onsubmit = (event) => {
  event.preventDefault();
  const id = get("import-account").value;
  if (!draftImport.length || !settings.accounts.some((account) => account.id === id)) return;
  const batch = draftImport.map((movement) => ({ ...movement, accountId: id, id: crypto.randomUUID() }));
  if (save([...records, ...batch])) {
    month = batch.reduce((latest, movement) => movement.date > latest ? movement.date : latest, batch[0].date).slice(0, 7);
    rememberAccount(id);
    get("filter").value = "all";
    render();
    get("import-editor").close();
    toast(batch.length + " movimientos importados");
  }
};

get("open-reset").onclick = () => {
  get("reset-form").reset();
  get("reset-editor").showModal();
};
get("reset-close").onclick = () => get("reset-editor").close();
get("reset-form").onsubmit = (event) => {
  event.preventDefault();
  const confirmation = new FormData(event.target).get("confirmation");
  if (confirmation !== "BORRAR") return;
  const resetSettings = { ...defaultSettings, householdStarterCleared: true };
  try {
    localStorage.setItem(settingsKey, JSON.stringify(resetSettings));
    try {
      localStorage.setItem(storageKey, "[]");
    } catch (error) {
      localStorage.setItem(settingsKey, JSON.stringify(settings));
      throw error;
    }
  } catch {
    toast("No se pudo reiniciar el almacenamiento.");
    return;
  }
  records = [];
  settings = resetSettings;
  activeView = "ledger";
  rememberAccount("");
  month = dateKey().slice(0, 7);
  get("filter").value = "all";
  cloud?.changed();
  render();
  get("reset-editor").close();
  toast("Balance volvió a cero.");
};

const guestThemeKey = "balance.theme.guest.v1";
const allowedThemes = ["green", "blue", "pink"];
let themeKey = guestThemeKey;

function readTheme(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function applyTheme(value) {
  const theme = allowedThemes.includes(value) ? value : "green";
  const root = document.documentElement;
  root.dataset.theme = theme;
  get("theme").value = theme;
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue("--page").trim();
}

function setThemeProfile(id, legacyTheme) {
  themeKey = id ? "balance.theme.device.v1:" + id : guestThemeKey;
  const saved = readTheme(themeKey);
  if (allowedThemes.includes(saved)) {
    applyTheme(saved);
    return;
  }
  const fallback = readTheme(guestThemeKey) ?? legacyTheme;
  applyTheme(fallback);
  if (id && allowedThemes.includes(fallback)) {
    try {
      localStorage.setItem(themeKey, fallback);
    } catch {
      // The color still applies for this visit.
    }
  }
}

get("theme").onchange = ({ target }) => {
  const next = target.value;
  if (!allowedThemes.includes(next)) return;
  applyTheme(next);
  try {
    localStorage.setItem(themeKey, next);
  } catch {
    toast("El color se aplicó para esta visita. No se pudo guardar en este dispositivo.");
  }
};

applyTheme(readTheme(guestThemeKey));

render();
if (activeView === "settings") get("cloud-title").focus();
notify();
cloud = connectCloud({
  get, toast,
  onHouseholdSession: (id) => sharing.session(id),
  onThemeProfile: setThemeProfile,
  read: () => ({ records, settings }),
  empty: { records: [], settings: defaultSettings },
  normalize: (state) => JSON.parse(JSON.stringify({
    records: withoutUntouchedExamples(state.records),
    settings: { ...defaultSettings, ...state.settings },
  })),
  restore: (state) => {
    const restored = withoutUntouchedExamples(state.records);
    const nextSettings = { ...defaultSettings, ...state.settings };
    const previousSelection = settings.accounts.find((account) => account.id === preferredAccount);
    localStorage.setItem(storageKey, JSON.stringify(restored));
    try {
      localStorage.setItem(settingsKey, JSON.stringify(nextSettings));
    } catch (error) {
      localStorage.setItem(storageKey, JSON.stringify(records));
      throw error;
    }
    records = restored;
    settings = nextSettings;
    if (previousSelection && !settings.accounts.some((account) => account.id === preferredAccount)) {
      const sameName = settings.accounts.find((account) =>
        account.name.toLocaleLowerCase("es-AR") === previousSelection.name.toLocaleLowerCase("es-AR"));
      if (sameName) rememberAccount(sameName.id);
    }
    render();
  },
});
