import { formatAmount, parseAmount } from "./amounts.js";

const compare = new Intl.Collator("es-AR", { sensitivity: "base" });

function words(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es-AR").match(/[\p{L}\p{N}]+/gu) ?? [];
}

function oneTypo(left, right) {
  if (Math.abs(left.length - right.length) > 1) return false;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  let index = 0;
  while (index < shorter.length && shorter[index] === longer[index]) index++;
  if (shorter.length !== longer.length) return shorter.slice(index) === longer.slice(index + 1);
  return shorter.slice(index + 1) === longer.slice(index + 1) ||
    (shorter[index] === longer[index + 1] && shorter[index + 1] === longer[index] &&
      shorter.slice(index + 2) === longer.slice(index + 2));
}

export function filterHousehold(items, { query, section, status }) {
  const terms = words(query);
  return items.filter((item) => {
    if ((section && item.section !== section) || (status !== "all" && item.status !== status)) return false;
    if (!terms.length) return true;
    const labels = words(item.name + " " + item.section);
    return terms.every((term) => labels.some((label) => label.includes(term) ||
      (term.length >= 4 && oneTypo(term, label))));
  });
}

export function sectionBudget(items, limit) {
  const spent = items.reduce((sum, item) => sum + (item.status === "owned" ? item.price ?? 0 : 0), 0);
  const estimated = items.reduce((sum, item) => sum + (item.status === "pending" ? item.price ?? 0 : 0), 0);
  return { spent, estimated, available: limit === undefined ? null : limit - spent };
}

export function connectHousehold({ get, element, money, toast, read, write, purchase, linked }) {
  const dialog = get("household-editor");
  const form = get("household-form");
  const statusFilter = get("household-filter");
  const sectionFilter = get("household-section-filter");
  const queryInput = get("household-query");
  const clear = get("household-clear");
  const field = (name) => form.elements.namedItem(name);
  let activeAccount = "";
  let editorAccount = "";
  let editing = null;
  let editorVersion;
  let budgetSelection;
  let saving = false;
  const budgetForm = get("household-budget-form");
  const priorityOrder = { soon: 0, normal: 1, later: 2 };

  function summary(items, label) {
    if (!items.length) return "0 artículos";
    const priced = items.filter((item) => item.price !== null);
    const count = items.length + (items.length === 1 ? " artículo" : " artículos");
    if (!priced.length) return count + " · Sin precio";
    const suffix = priced.length < items.length ? " · " + (items.length - priced.length) + " sin precio" : "";
    return count + " · " + label + " " + money(priced.reduce((sum, item) => sum + item.price, 0)) + suffix;
  }

  function resetFilters() {
    queryInput.value = "";
    sectionFilter.value = "";
    statusFilter.value = "all";
  }

  function render(account = activeAccount) {
    if (account !== activeAccount) resetFilters();
    activeAccount = account;
    const { items: allItems, budgets, version } = read(account);
    get("household-owned").textContent = summary(allItems.filter((item) => item.status === "owned"), "Gastado");
    get("household-pending").textContent = summary(allItems.filter((item) => item.status === "pending"), "Estimado");
    const sectionNames = [...new Set(allItems.map((item) => item.section))];
    if (JSON.stringify(sectionNames) !== JSON.stringify([...sectionFilter.options].slice(1).map((option) => option.value))) {
      const selected = sectionFilter.value;
      sectionFilter.replaceChildren(new Option("Todas las secciones", ""),
        ...sectionNames.map((name) => new Option(name, name)));
      sectionFilter.value = sectionNames.includes(selected) ? selected : "";
    }
    const query = queryInput.value.trim();
    const visible = filterHousehold(allItems, { query, section: sectionFilter.value, status: statusFilter.value });
    clear.hidden = !query && !sectionFilter.value && statusFilter.value === "all";
    const count = clear.hidden ? String(visible.length) : visible.length + " de " + allItems.length;
    const unit = allItems.length === 1 ? " artículo" : " artículos";
    const result = get("household-count");
    if (result.textContent !== count + unit) result.textContent = count + unit;
    const sections = new Map();
    for (const item of visible) {
      if (!sections.has(item.section)) sections.set(item.section, []);
      sections.get(item.section).push(item);
    }
    get("household-list").replaceChildren(...[...sections].map(([section, items]) => {
        const panel = element("section", undefined, "panel household-section");
        const list = element("ul");
        const sectionItems = allItems.filter((item) => item.section === section);
        const budget = sectionBudget(sectionItems, Object.hasOwn(budgets, section) ? budgets[section] : undefined);
        const missingPrices = sectionItems.filter((item) => item.price === null).length;
        const heading = element("div", undefined, "household-section-heading");
        const editBudget = element("button", budget.available === null ? "Fijar presupuesto" : "Editar presupuesto");
        editBudget.type = "button";
        editBudget.onclick = () => {
          budgetSelection = { account, section, version };
          get("household-budget-title").textContent = "Presupuesto de " + section;
          budgetForm.elements.namedItem("budget").value = budget.available === null ? "" : formatAmount(budgets[section]);
          get("household-budget-error").textContent = "";
          get("household-budget-editor").showModal();
        };
        heading.append(element("h2", section), editBudget);
        const budgetSummary = budget.available === null ? "Pendiente estimado " + money(budget.estimated)
          : "Presupuesto " + money(budgets[section]) + " · Disponible " + money(budget.available) +
            " · Pendiente estimado " + money(budget.estimated);
        const sorted = [...items].sort((a, b) =>
          Number(a.status === "owned") - Number(b.status === "owned") ||
          (a.status === "owned" ? 0 : (priorityOrder[a.priority] ?? 1) - (priorityOrder[b.priority] ?? 1)));
        for (const item of sorted) {
          const row = element("li", undefined, "household-item");
          const description = element("div", undefined, "household-item-name");
          const owned = item.status === "owned";
          description.append(element("strong", item.name),
            element("span", owned ? "Ya lo tengo" : "Me falta", owned ? "badge paid" : "badge soon"));
          if (!owned && ["soon", "later"].includes(item.priority)) {
            description.append(element("small", item.priority === "soon" ? "Comprar pronto" : "Puede esperar"));
          }
          const price = element("div", undefined, "household-price");
          if (item.price === null) price.append(element("small", "Sin precio"));
          else price.append(element("strong", money(item.price)), element("small", owned ? "Pagado" : "Estimado"));
          const edit = element("button", "Editar");
          edit.type = "button";
          edit.setAttribute("aria-label", "Editar " + item.name);
          edit.onclick = () => open(item);
          const actions = element("div", undefined, "household-item-actions");
          if (linked(item.id)) actions.append(element("span", "En Gestor", "badge paid"));
          else {
            const buy = element("button", owned ? "Vincular gasto" : "Registrar compra");
            buy.type = "button";
            buy.onclick = () => purchase(account, item, version);
            actions.append(buy);
          }
          actions.append(edit);
          row.append(description, price, actions);
          list.append(row);
        }
        const pricesNote = missingPrices ? " · " + missingPrices + " sin precio" : "";
        panel.append(heading, element("p", budgetSummary + pricesNote, budget.available < 0 ? "negative-text" : ""), list);
        return panel;
      }));
    if (!visible.length) {
      get("household-list").append(element("p", allItems.length ? "No hay artículos que coincidan con la búsqueda y los filtros."
        : "Todavía no hay artículos. Agregá el primero para empezar tu lista.", "panel empty"));
    }
  }

  function syncLabel() {
    get("household-price-label").textContent = field("status").value === "owned" ? "Precio pagado (ARS)" : "Precio estimado (ARS)";
  }

  function open(item = null) {
    if (!activeAccount) return;
    editorAccount = activeAccount;
    editing = item;
    form.reset();
    const { items, version } = read(editorAccount);
    editorVersion = version;
    const sections = [...new Set(items.map((record) => record.section))].sort(compare.compare);
    get("household-sections").replaceChildren(...sections.map((section) => new Option(section, section)));
    get("household-editor-title").textContent = item ? "Editar artículo" : "Agregar artículo";
    get("household-delete").hidden = !item;
    get("household-error").textContent = "";
    if (!item) field("section").value = sectionFilter.value;
    if (item) {
      field("name").value = item.name;
      field("section").value = item.section;
      field("status").value = item.status;
      field("priority").value = item.priority ?? "normal";
      field("price").value = item.price === null ? "" : formatAmount(item.price);
    }
    syncLabel();
    dialog.showModal();
  }

  get("household-close").onclick = () => dialog.close();
  get("household-add").onclick = () => open();
  queryInput.oninput = () => render();
  sectionFilter.onchange = () => render();
  statusFilter.onchange = () => render();
  clear.onclick = () => {
    resetFilters();
    render();
    queryInput.focus();
  };
  field("status").onchange = syncLabel;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const { items, budgets } = read(editorAccount);
    const name = field("name").value.trim();
    const sectionInput = field("section").value.trim();
    const section = items.find((item) => compare.compare(item.section, sectionInput) === 0)?.section ?? sectionInput;
    const status = field("status").value;
    const price = field("price").value.trim() === "" ? null : parseAmount(field("price").value);
    if (!name || !section || (price !== null && (!Number.isSafeInteger(price) || price < 0 || price > 99999999999))) {
      get("household-error").textContent = "Completá el nombre y la sección. Si ingresás un precio, debe ser válido.";
      return;
    }
    const item = { id: editing?.id ?? crypto.randomUUID(), name, section, status, price, priority: field("priority").value };
    const next = editing ? items.map((entry) => entry.id === item.id ? item : entry) : [...items, item];
    saving = true;
    try {
      if (await write(editorAccount, { items: next, budgets }, editorVersion)) {
        dialog.close();
        toast("Artículo guardado");
      } else get("household-error").textContent = "Cerrá y volvé a abrir el artículo para revisar la versión más reciente.";
    } finally { saving = false; }
  };
  get("household-delete").onclick = async () => {
    if (saving || !confirm("¿Eliminar este artículo de la lista?")) return;
    const { items, budgets } = read(editorAccount);
    saving = true;
    try {
      if (await write(editorAccount, { items: items.filter((item) => item.id !== editing.id), budgets }, editorVersion)) {
        dialog.close();
        toast("Artículo eliminado");
      }
    } finally { saving = false; }
  };
  get("household-budget-close").onclick = () => get("household-budget-editor").close();
  budgetForm.onsubmit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const { account, section, version } = budgetSelection;
    const { items, budgets } = read(account);
    const input = budgetForm.elements.namedItem("budget").value.trim();
    const next = { ...budgets };
    if (input === "") delete next[section];
    else {
      const limit = parseAmount(input);
      if (!Number.isSafeInteger(limit) || limit < 0) {
        get("household-budget-error").textContent = "Ingresá un presupuesto con un formato como 20.000,50.";
        return;
      }
      Object.defineProperty(next, section, { value: limit, enumerable: true, writable: true, configurable: true });
    }
    saving = true;
    try {
      if (await write(account, { items, budgets: next }, version)) {
        get("household-budget-editor").close();
        toast("Presupuesto guardado");
      }
    } finally { saving = false; }
  };
  return { render };
}
