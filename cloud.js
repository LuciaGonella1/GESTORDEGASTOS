import { createClient } from "@supabase/supabase-js";
import { connectDeviceLink } from "./device-link.js";
import { combineDeviceState, mergeState, sameState } from "./cloud-state.js";

const ownerKey = "balance.sync.owner.v1";
const guestKey = "balance.sync.guest.v1";
const pendingJoinKey = "balance.sync.device-join-pending.v1";
const profileKey = (id) => "balance.sync.profile.v1:" + id;
const backupKey = (id) => "balance.sync.import-backup.v1:" + id;
const joinKey = (id) => "balance.sync.device-join.v1:" + id;

function readStored(key) {
  return JSON.parse(localStorage.getItem(key));
}

export function connectCloud({ get, toast, read, restore, normalize, empty, onTheme, onHouseholdSession }) {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const status = get("cloud-status");
  if (!url || !key) {
    status.textContent = "La sincronización requiere configurar Supabase.";
    return null;
  }

  const client = createClient(url, key);
  const emptyState = normalize(empty);
  let user = null;
  let base = null;
  let channel = null;
  let busy = false;
  let requested = false;
  let initialized = false;
  let usable = false;
  let sessionVersion = 0;
  let initialChoice = "";
  let joiningDevice = false;
  let receivedLink = false;

  function switchLocalUser(id) {
    const oldOwner = localStorage.getItem(ownerKey);
    if (oldOwner === id) return id ? readStored(profileKey(id))?.base ?? null : null;
    const current = normalize(read());
    const archived = id ? readStored(profileKey(id)) : null;
    if (oldOwner) {
      localStorage.setItem(profileKey(oldOwner), JSON.stringify({
        base: readStored(profileKey(oldOwner))?.base ?? null,
        snapshot: current,
      }));
    } else if (id) {
      localStorage.setItem(guestKey, JSON.stringify(current));
    }
    if (oldOwner || archived) restore(id ? archived?.snapshot ?? emptyState : readStored(guestKey) ?? emptyState);
    if (id) localStorage.setItem(ownerKey, id);
    else localStorage.removeItem(ownerKey);
    return archived?.base ?? null;
  }

  function showChoices(show) {
    get("merge-device").hidden = !show;
    get("download-cloud").hidden = !show;
    get("email-alerts").disabled = show || !usable;
  }

  function showBackup() {
    get("download-backup").hidden = !user || !localStorage.getItem(backupKey(user.id));
  }

  function adopt(id, confirmed, display) {
    const current = normalize(read());
    if (!sameState(current, display)) restore(display);
    base = confirmed;
    localStorage.setItem(profileKey(id), JSON.stringify({ base }));
    if (receivedLink) localStorage.removeItem(joinKey(id));
    receivedLink = false;
    initialChoice = "";
    showChoices(false);
    showBackup();
    const dirty = !sameState(confirmed, display);
    get("storage-label").textContent = dirty ? "Moneda ARS · Cambios pendientes de sincronizar"
      : "Moneda ARS · Sincronizado entre dispositivos";
    status.textContent = dirty ? "Guardando los cambios más recientes…" : "Sincronizado con tu cuenta.";
    if (dirty) requested = true;
  }

  function pauseForConflict() {
    showChoices(true);
    status.textContent = "Este dispositivo y la nube tienen datos distintos. Elegí cómo continuar. Guardaremos una copia de los datos de este dispositivo.";
  }

  async function setUser(next, event) {
    let joinedNow = false;
    if (next && (event === "SIGNED_IN" || event === "INITIAL_SESSION")) {
      joinedNow = joiningDevice;
      try {
        joinedNow ||= localStorage.getItem(pendingJoinKey) === "1";
        if (joinedNow) localStorage.removeItem(pendingJoinKey);
      } catch {
        // In-memory intent still applies when persisted browser storage is unavailable.
      }
      if (joinedNow) joiningDevice = false;
    }
    onTheme(next?.user_metadata?.balance_theme, Boolean(next));
    get("device-password").closest("details").hidden =
      !next?.email || next.email.endsWith("@balance-device.invalid");
    if (initialized && user?.id === next?.id) {
      user = next;
      return;
    }
    initialized = true;
    pairing.reset();
    sessionVersion++;
    if (channel) void client.removeChannel(channel);
    channel = null;
    user = next;
    base = null;
    usable = false;
    initialChoice = "";
    receivedLink = false;
    get("login").hidden = Boolean(user);
    get("cloud-options").hidden = !user;
    get("storage-label").textContent = "Moneda ARS · Datos guardados en este navegador";
    showChoices(false);
    try {
      base = switchLocalUser(user?.id ?? null);
      if (user && base === null) {
        if (joinedNow) localStorage.setItem(joinKey(user.id), "1");
        receivedLink = Boolean(localStorage.getItem(joinKey(user.id)));
      }
      showBackup();
      usable = Boolean(user);
    } catch {
      status.textContent = "No se pudo preparar el almacenamiento para sincronizar.";
      onHouseholdSession(user?.id ?? null);
      return;
    }
    onHouseholdSession(user?.id ?? null);
    if (!user) {
      status.textContent = "Usá el mismo correo en ambos dispositivos para sincronizar tus cuentas y movimientos.";
      return;
    }
    status.textContent = "Conectando con tus datos…";
    const id = user.id;
    channel = client.channel("balance-account:" + id).on("postgres_changes", {
      event: "*", schema: "public", table: "balance_accounts", filter: "user_id=eq." + id,
    }, () => { if (user?.id === id) requestSync(); }).subscribe((phase) => {
      if (phase === "SUBSCRIBED" && user?.id === id) requestSync();
    });
    requestSync();
  }

  function requestSync() {
    if (!user || !usable) return;
    requested = true;
    if (!busy && !document.querySelector("dialog[open]")) void sync();
  }

  async function sync() {
    busy = true;
    requested = false;
    const version = sessionVersion;
    const id = user.id;
    try {
      const { data, error } = await client.from("balance_accounts").select("state,revision").eq("user_id", id).maybeSingle();
      if (version !== sessionVersion || document.querySelector("dialog[open]")) return;
      if (error) throw error;
      const local = normalize(read());
      const remote = data ? normalize(data.state) : emptyState;
      let merged;
      if (base === null) {
        if ((data || receivedLink) && !sameState(local, emptyState) && !sameState(local, remote)) {
          if (!initialChoice) {
            pauseForConflict();
            return;
          }
          if (!localStorage.getItem(backupKey(id))) localStorage.setItem(backupKey(id), JSON.stringify(local));
          merged = initialChoice === "merge" ? combineDeviceState(emptyState, local, remote) : remote;
        } else merged = data ? remote : local;
      } else {
        merged = mergeState(base, local, remote);
      }

      if (sameState(merged, remote)) {
        if (!sameState(base, remote) || !sameState(local, remote)) adopt(id, remote, remote);
        else {
          showChoices(false);
          get("storage-label").textContent = "Moneda ARS · Sincronizado entre dispositivos";
          status.textContent = "Sincronizado con tu cuenta.";
        }
        return;
      }
      status.textContent = "Guardando cambios…";
      const revision = crypto.randomUUID();
      const result = data
        ? await client.from("balance_accounts").update({ state: merged, revision })
          .eq("user_id", id).eq("revision", data.revision).select("revision").maybeSingle()
        : await client.from("balance_accounts").insert({ user_id: id, state: merged, revision }).select("revision").single();
      if (version !== sessionVersion || document.querySelector("dialog[open]")) return;
      if (result.error && result.error.code !== "23505") throw result.error;
      if (!result.data) {
        setTimeout(requestSync, 250);
        return;
      }
      const latest = normalize(read());
      adopt(id, merged, mergeState(local, latest, merged));
    } catch {
      if (version === sessionVersion) {
        status.textContent = "Conexión pendiente. Balance reintentará sincronizar; los cambios de este dispositivo siguen guardados.";
      }
    } finally {
      busy = false;
      if (requested && user && usable) requestSync();
    }
  }

  get("merge-device").onclick = () => {
    initialChoice = "merge";
    requestSync();
  };
  get("download-cloud").onclick = () => {
    if (!confirm("¿Usar los datos de la nube? Podrás descargar una copia de los datos de este dispositivo desde Ajustes.")) return;
    initialChoice = "cloud";
    requestSync();
  };
  get("download-backup").onclick = () => {
    if (!user) return;
    const backup = localStorage.getItem(backupKey(user.id));
    if (!backup) return;
    const href = URL.createObjectURL(new Blob([backup], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = "balance-respaldo-dispositivo.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };
  get("login").onsubmit = async (event) => {
    event.preventDefault();
    const data = new FormData(event.target);
    const email = data.get("email");
    const password = data.get("password");
    if (password) {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) status.textContent = "No se pudo entrar con ese correo y contraseña.";
      else event.target.reset();
    } else {
      const { error } = await client.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin } });
      status.textContent = error ? "No se pudo enviar el enlace de acceso." : "Revisá tu correo para entrar.";
    }
  };
  get("device-password").onsubmit = async (event) => {
    event.preventDefault();
    if (!user) return;
    const password = new FormData(event.target).get("password");
    const { error } = await client.auth.updateUser({ password });
    if (error) toast("No se pudo guardar la contraseña. Si tu sesión es antigua, volvé a iniciar sesión.");
    else {
      event.target.reset();
      toast("Contraseña guardada. Podés usarla en el otro dispositivo.");
    }
  };
  get("logout").onclick = async () => {
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) toast("No se pudo cerrar la sesión.");
  };

  const pairing = connectDeviceLink({
    client, get,
    joining: (value) => {
      joiningDevice = value;
      try {
        if (value) localStorage.setItem(pendingJoinKey, "1");
        else localStorage.removeItem(pendingJoinKey);
      } catch {
        // The current page can still handle the join.
      }
    },
    ready: (id) => user?.id === id && base !== null && sameState(base, normalize(read())),
  });
  client.auth.onAuthStateChange((event, session) => {
    setTimeout(() => { void setUser(session?.user ?? null, event); }, 0);
  });
  document.addEventListener("close", requestSync, true);
  window.addEventListener("online", requestSync);
  window.addEventListener("focus", requestSync);
  window.addEventListener("pageshow", requestSync);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") requestSync();
  });
  setInterval(() => { if (document.visibilityState === "visible") requestSync(); }, 5000);

  return {
    changed: requestSync,
    async household(action, target = null, payload = null, expected = null) {
      if (!user) throw new Error("Sign in required");
      const version = sessionVersion;
      const result = action === "read"
        ? await client.rpc("balance_household_snapshot")
        : await client.rpc("balance_household_command", { action, target, payload, expected });
      if (version !== sessionVersion) throw new Error("Session changed");
      if (result.error) throw result.error;
      return result.data;
    },
    async setTheme(theme) {
      if (!user) return false;
      const version = sessionVersion;
      const { data, error } = await client.auth.updateUser({ data: { balance_theme: theme } });
      if (error || sessionVersion !== version || data?.user?.id !== user?.id) return false;
      onTheme(theme, true);
      return true;
    },
  };
}
