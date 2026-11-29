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

export function connectHousehold({ get, element, money, toast, read, write }) {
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
    const items = read(account);
    get("household-owned").textContent = summary(items.filter((item) => item.status === "owned"), "Gastado");
    get("household-pending").textContent = summary(items.filter((item) => item.status === "pending"), "Estimado");
    const sectionNames = [...new Set(items.map((item) => item.section))];
    if (JSON.stringify(sectionNames) !== JSON.stringify([...sectionFilter.options].slice(1).map((option) => option.value))) {
      const selected = sectionFilter.value;
      sectionFilter.replaceChildren(new Option("Todas las secciones", ""),
        ...sectionNames.map((name) => new Option(name, name)));
      sectionFilter.value = sectionNames.includes(selected) ? selected : "";
    }
    const query = queryInput.value.trim();
    const visible = filterHousehold(items, { query, section: sectionFilter.value, status: statusFilter.value });
    clear.hidden = !query && !sectionFilter.value && statusFilter.value === "all";
    const count = clear.hidden ? String(visible.length) : visible.length + " de " + items.length;
    const unit = items.length === 1 ? " artículo" : " artículos";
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
        for (const item of items) {
          const row = element("li", undefined, "household-item");
          const description = element("div", undefined, "household-item-name");
          const owned = item.status === "owned";
          description.append(element("strong", item.name),
            element("span", owned ? "Ya lo tengo" : "Me falta", owned ? "badge paid" : "badge soon"));
          const price = element("div", undefined, "household-price");
          if (item.price === null) price.append(element("small", "Sin precio"));
          else price.append(element("strong", money(item.price)), element("small", owned ? "Pagado" : "Estimado"));
          const edit = element("button", "Editar");
          edit.type = "button";
          edit.setAttribute("aria-label", "Editar " + item.name);
          edit.onclick = () => open(item);
          row.append(description, price, edit);
          list.append(row);
        }
        panel.append(element("h2", section), list);
        return panel;
      }));
    if (!visible.length) {
      get("household-list").append(element("p", items.length ? "No hay artículos que coincidan con la búsqueda y los filtros."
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
    const sections = [...new Set(read(editorAccount).map((record) => record.section))].sort(compare.compare);
    get("household-sections").replaceChildren(...sections.map((section) => new Option(section, section)));
    get("household-editor-title").textContent = item ? "Editar artículo" : "Agregar artículo";
    get("household-delete").hidden = !item;
    get("household-error").textContent = "";
    if (!item) field("section").value = sectionFilter.value;
    if (item) {
      field("name").value = item.name;
      field("section").value = item.section;
      field("status").value = item.status;
      field("price").value = item.price === null ? "" : item.price / 100;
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
  form.onsubmit = (event) => {
    event.preventDefault();
    const items = read(editorAccount);
    const name = field("name").value.trim();
    const sectionInput = field("section").value.trim();
    const section = items.find((item) => compare.compare(item.section, sectionInput) === 0)?.section ?? sectionInput;
    const status = field("status").value;
    const price = field("price").value === "" ? null : Math.round(Number(field("price").value) * 100);
    if (!name || !section || (price !== null && (!Number.isSafeInteger(price) || price < 0 || price > 99999999999))) {
      get("household-error").textContent = "Completá el nombre y la sección. Si ingresás un precio, debe ser válido.";
      return;
    }
    const item = { id: editing?.id ?? crypto.randomUUID(), name, section, status, price };
    const next = editing ? items.map((entry) => entry.id === item.id ? item : entry) : [...items, item];
    if (write(editorAccount, next)) {
      dialog.close();
      toast("Artículo guardado");
    }
  };
  get("household-delete").onclick = () => {
    if (confirm("¿Eliminar este artículo de la lista?") &&
        write(editorAccount, read(editorAccount).filter((item) => item.id !== editing.id))) {
      dialog.close();
      toast("Artículo eliminado");
    }
  };
  return { render };
}
