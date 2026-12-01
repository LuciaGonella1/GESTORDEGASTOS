import { accountId } from "./ledger.js";

function normalize(text) {
  return text.trim().normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es-AR").replace(/\s+/g, " ");
}

export function expenseSuggestions(records, account, query) {
  const search = normalize(query);
  if (!account || !search) return [];
  const prefixes = [];
  const matches = [];
  const seen = new Set();
  for (let index = records.length - 1; index >= 0 && prefixes.length < 6; index--) {
    const record = records[index];
    if (record.type !== "expense" || accountId(record) !== account || !record.title) continue;
    const key = normalize(record.title);
    if (seen.has(key)) continue;
    seen.add(key);
    if (key.startsWith(search)) prefixes.push(record.title);
    else if (search.length > 1 && key.includes(search) && matches.length < 6) matches.push(record.title);
  }
  return [...prefixes, ...matches].slice(0, 6);
}

export function connectExpenseSuggestions({ input, list, read }) {
  let options = [];
  let active = -1;

  function close() {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  }

  function choose(index) {
    input.value = options[index];
    close();
  }

  function update() {
    options = read(input.value);
    active = -1;
    input.removeAttribute("aria-activedescendant");
    list.replaceChildren(...options.map((title, index) => {
      const option = document.createElement("li");
      option.id = list.id + "-" + index;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      option.textContent = title;
      option.onclick = () => choose(index);
      return option;
    }));
    list.hidden = options.length === 0;
    input.setAttribute("aria-expanded", String(!list.hidden));
  }

  input.addEventListener("input", update);
  input.addEventListener("focus", update);
  input.addEventListener("blur", close);
  list.addEventListener("pointerdown", (event) => event.preventDefault());
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape" && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "Enter" && !list.hidden && active !== -1) {
      event.preventDefault();
      choose(active);
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    if (list.hidden) update();
    if (!options.length) return;
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    list.children[active]?.setAttribute("aria-selected", "false");
    active = active === -1 && step === -1 ? options.length - 1 : (active + step + options.length) % options.length;
    const option = list.children[active];
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  });
  input.closest("dialog").addEventListener("close", close);
}
