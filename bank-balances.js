import { accountId } from "./ledger.js";

export function bankBalances({ institutions, entries, openings, investments, account, today }) {
  const banks = new Map(institutions.map((name) => {
    const opening = openings[name];
    const usable = opening && opening.date <= today;
    return [name, {
      name, opening, ARS: usable ? opening.ARS : 0, USD: usable ? opening.USD : 0,
      invested: { ARS: 0, USD: 0 },
    }];
  }));

  function post(name, amount, date) {
    const bank = banks.get(name);
    if (!bank || date > today || (bank.opening && date < bank.opening.date)) return;
    bank.ARS += amount;
  }

  for (const entry of entries) {
    if (entry.type === "transfer") {
      if (accountId(entry) === account) post(entry.fromInstitution, -entry.amount, entry.date);
      if (entry.toAccountId === account) post(entry.toInstitution, entry.amount, entry.date);
    } else if (entry.institution && entry.method !== "Efectivo") {
      if (entry.type === "expense" && entry.payments.length) {
        for (const payment of entry.payments) post(entry.institution, -payment.amount, payment.date);
      } else if (entry.settled) {
        post(entry.institution, (entry.type === "income" ? 1 : -1) * entry.amount, entry.paidDates?.[entry.index] ?? entry.date);
      }
    }
  }

  for (const entry of investments) {
    const bank = banks.get(entry.institution);
    if (bank && entry.kind !== "cash" && entry.date <= today) bank.invested[entry.currency] += entry.amount;
  }
  return [...banks.values()];
}

export function connectBankBalances({ get, element, toast, dateKey, institutions, readOpening, writeOpening }) {
  const dialog = get("bank-opening-editor");
  const form = get("bank-opening-form");
  const field = (name) => form.elements.namedItem(name);
  const formats = Object.fromEntries(["ARS", "USD"].map((currency) => [currency,
    new Intl.NumberFormat("es-AR", { style: "currency", currency, currencyDisplay: "code" })]));
  const format = (amount, currency) => formats[currency].format(amount / 100);
  let editing;

  function open(account, name) {
    editing = { account, name };
    const opening = readOpening(account, name);
    form.reset();
    get("bank-opening-title").textContent = "Saldo inicial · " + name;
    get("bank-opening-error").textContent = "";
    field("ARS").value = opening ? opening.ARS / 100 : 0;
    field("USD").value = opening ? opening.USD / 100 : 0;
    field("date").max = dateKey();
    field("date").value = opening?.date ?? dateKey();
    dialog.showModal();
  }

  get("bank-opening-close").onclick = () => dialog.close();
  form.onsubmit = (event) => {
    event.preventDefault();
    const date = field("date").value;
    const ARS = Math.round(Number(field("ARS").value) * 100);
    const USD = Math.round(Number(field("USD").value) * 100);
    if (![ARS, USD].every((amount) => Number.isSafeInteger(amount) && Math.abs(amount) <= 99999999999) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < "1900-01-01" || date > dateKey()) {
      get("bank-opening-error").textContent = "Revisá los importes y la fecha del saldo inicial.";
      return;
    }
    if (writeOpening(editing.account, editing.name, { ARS, USD, date })) {
      dialog.close();
      toast("Saldo inicial guardado");
    }
  };

  return {
    render({ entries, openings, investments, account, today }) {
      const banks = bankBalances({ institutions, entries, openings, investments, account, today });
      get("bank-list").replaceChildren(...banks.map((bank) => {
        const row = element("li", undefined, "bank-row");
        const amounts = element("div", undefined, "bank-amounts");
        amounts.append(element("strong", format(bank.ARS, "ARS")), element("strong", format(bank.USD, "USD")));
        const invested = ["ARS", "USD"].filter((currency) => bank.invested[currency])
          .map((currency) => format(bank.invested[currency], currency));
        if (invested.length) amounts.append(element("small", "Invertido · " + invested.join(" · ")));
        const edit = element("button", "Saldo inicial");
        edit.type = "button";
        edit.setAttribute("aria-label", "Saldo inicial de " + bank.name);
        edit.onclick = () => open(account, bank.name);
        row.append(element("strong", bank.name), amounts, edit);
        return row;
      }));
    },
  };
}
