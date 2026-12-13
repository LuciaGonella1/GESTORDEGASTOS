import test from "node:test";
import assert from "node:assert/strict";
import { combineDeviceState, mergeState, sameState } from "../cloud-state.js";

test("compare synced data independently of JSON object key order", () => {
  assert.ok(sameState({ id: "test", amount: 100 }, { amount: 100, id: "test" }));
});

test("concurrent changes to different records, fields and payment statuses survive", () => {
  const base = { records: [
    { id: "card", title: "Plan", amount: 1200, paid: [] },
    { id: "delete", amount: 200 },
  ], settings: { accountOpenings: {} } };
  const local = { records: [
    { id: "card", title: "Compra", amount: 1200, paid: [0] },
    { id: "from-phone", amount: 300 },
  ], settings: { accountOpenings: { hogar: { "2027-02": 100 } } } };
  const remote = { records: [
    { id: "card", title: "Plan", amount: 1500, paid: [1] },
    { id: "delete", amount: 230 },
    { id: "from-desktop", amount: 400 },
  ], settings: { accountOpenings: { hogar: { "2027-01": 250 } } } };
  assert.deepEqual(mergeState(base, local, remote), {
    records: [
      { id: "card", title: "Compra", amount: 1500, paid: [1, 0] },
      { id: "from-desktop", amount: 400 },
      { id: "from-phone", amount: 300 },
    ],
    settings: { accountOpenings: { hogar: { "2027-01": 250, "2027-02": 100 } } },
  });
});

test("combining device copies maps duplicate account names and retains each device's distinct records", () => {
  const empty = { records: [], settings: { accounts: [{ id: "principal", name: "Principal" }] } };
  const local = { records: [{ id: "local", accountId: "phone", toAccountId: "principal" }],
    settings: { accounts: [...empty.settings.accounts, { id: "phone", name: "luchita" }],
      accountOpenings: { phone: { "2027-02": 500 } },
      investments: [{ id: "fund", accountId: "phone" }] } };
  const remote = { records: [{ id: "remote", accountId: "cloud" }],
    settings: { accounts: [...empty.settings.accounts, { id: "cloud", name: "Luchita" }],
      accountOpenings: { cloud: { "2027-01": 225 } } } };
  const merged = combineDeviceState(empty, local, remote);
  assert.deepEqual(merged.settings.accounts, remote.settings.accounts);
  assert.equal(merged.records.length, 2);
  assert.ok(merged.records.every((row) => row.accountId === "cloud"));
  assert.deepEqual(merged.settings.investments, [{ id: "fund", accountId: "cloud" }]);
  assert.deepEqual(merged.settings.accountOpenings, { cloud: { "2027-01": 225, "2027-02": 500 } });
});

test("concurrent changes to the same peso saving cannot duplicate converted dollars", () => {
  const source = { id: "saving", currency: "ARS", amount: 1000 };
  const other = { id: "other", currency: "ARS", amount: 100 };
  const bank = { ...source, amount: 400 };
  const localDollars = { id: "local", currency: "USD", amount: 6, exchangeSourceId: "saving" };
  const remoteDollars = { id: "remote", currency: "USD", amount: 10, exchangeSourceId: "saving" };
  const updated = { ...other, amount: 150 };
  const merged = mergeState([source, other], [bank, localDollars, other], [remoteDollars, updated]);
  assert.deepEqual(merged, [bank, localDollars, updated]);
});
