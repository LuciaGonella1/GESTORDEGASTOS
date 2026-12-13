function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function sameState(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => sameState(value, right[index]));
  }
  if (!object(left) || !object(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameState(left[key], right[key]));
}

function entriesById(entries) {
  return new Map(entries.map((entry) => [entry.id, entry]));
}

function mergeSavings(base, local, remote) {
  const grouped = [base, local, remote].map((entries) => {
    const groups = new Map();
    for (const entry of entries) {
      const id = entry.exchangeSourceId ?? entry.id;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(entry);
    }
    return groups;
  });
  const ids = new Set([...grouped[2].keys(), ...grouped[1].keys()]);
  return [...ids].flatMap((id) => {
    const [previous, here, there] = grouped.map((groups) => groups.get(id) ?? []);
    if (sameState(here, previous)) return there;
    if (sameState(there, previous)) return here;
    const previousIds = new Set(previous.map((entry) => entry.id));
    // Keep the peso debit and its new dollar balance together when the same saving changes on two devices.
    if ([...here, ...there].some((entry) => entry.exchangeSourceId && !previousIds.has(entry.id))) return here;
    const maps = [previous, here, there].map(entriesById);
    const entryIds = new Set([...maps[2].keys(), ...maps[1].keys()]);
    return [...entryIds].map((entryId) => mergeState(...maps.map((map) => map.get(entryId)))).filter(Boolean);
  });
}

export function mergeState(base, local, remote) {
  if (sameState(local, base)) return remote;
  if (sameState(remote, base) || sameState(local, remote)) return local;
  if (local === undefined || remote === undefined) return undefined;

  if (Array.isArray(local) && Array.isArray(remote) && (base === undefined || Array.isArray(base))) {
    const previous = base ?? [];
    if ([...previous, ...local, ...remote].every((entry) => object(entry) && typeof entry.id === "string")) {
      if ([...previous, ...local, ...remote].some((entry) => entry.exchangeSourceId)) {
        return mergeSavings(previous, local, remote);
      }
      const maps = [previous, local, remote].map(entriesById);
      const ids = new Set([...maps[2].keys(), ...maps[1].keys()]);
      return [...ids].map((id) => mergeState(...maps.map((map) => map.get(id)))).filter(Boolean);
    }
    if ([...previous, ...local, ...remote].every(Number.isInteger)) {
      const values = new Set([...remote, ...local]);
      return [...values].filter((value) => mergeState(previous.includes(value), local.includes(value), remote.includes(value)));
    }
  }

  if (object(local) && object(remote) && (base === undefined || object(base))) {
    const keys = new Set([...Object.keys(remote), ...Object.keys(local)]);
    const own = (value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined;
    return Object.fromEntries([...keys].flatMap((key) => {
      const value = mergeState(own(base, key), own(local, key), own(remote, key));
      return value === undefined ? [] : [[key, value]];
    }));
  }
  return local;
}

function accountName(account) {
  return account.name.trim().toLocaleLowerCase("es-AR");
}

export function combineDeviceState(empty, local, remote) {
  const remoteIds = new Set(remote.settings.accounts.map((account) => account.id));
  const names = new Map(remote.settings.accounts.map((account) => [accountName(account), account.id]));
  const mapped = new Map(local.settings.accounts.flatMap((account) => {
    const existing = names.get(accountName(account));
    return existing && !remoteIds.has(account.id) ? [[account.id, existing]] : [];
  }));
  const id = (key) => mapped.get(key) ?? key;
  const remap = (values) => Object.fromEntries(Object.entries(values ?? {}).map(([key, value]) => [id(key), value]));
  const prepared = {
    records: local.records.map((record) => {
      const next = { ...record };
      for (const key of ["accountId", "toAccountId", "householdListId"]) if (Object.hasOwn(next, key)) next[key] = id(next[key]);
      return next;
    }),
    settings: {
      ...local.settings,
      accounts: local.settings.accounts.filter((account) => !mapped.has(account.id)),
      investments: (local.settings.investments ?? []).map((entry) =>
        entry.accountId ? { ...entry, accountId: id(entry.accountId) } : entry),
      accountOpenings: remap(local.settings.accountOpenings),
      spendingPlans: remap(local.settings.spendingPlans),
      householdItems: remap(local.settings.householdItems),
      householdBudgets: remap(local.settings.householdBudgets),
    },
  };
  return mergeState(empty, remote, prepared);
}
