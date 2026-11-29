import { createClient } from "@supabase/supabase-js";

export function connectCloud({ get, toast, read, restore, onTheme, onHouseholdSession }) {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const status = get("cloud-status");
  if (!url || !key) {
    status.textContent = "La sincronización y el correo requieren configurar Supabase y el servicio de correo.";
    return null;
  }

  const client = createClient(url, key);
  let user = null;
  let revision = null;
  let owner = null;
  let dirty = false;
  let active = false;
  let syncing = false;
  let sessionVersion = 0;

  function showChoices(cloudExists) {
    get("download-cloud").hidden = !cloudExists;
    get("upload-local").hidden = cloudExists;
    get("email-alerts").disabled = true;
  }

  async function fetchState(id) {
    return client.from("balance_accounts").select("state,revision").eq("user_id", id).maybeSingle();
  }

  function applyCloud(row) {
    restore(row.state);
    revision = row.revision;
    owner = user.id;
    active = true;
    dirty = false;
    get("download-cloud").hidden = true;
    get("upload-local").hidden = true;
    get("email-alerts").disabled = false;
    get("storage-label").textContent = "Moneda ARS · Datos guardados en este navegador y sincronizados con Supabase";
    status.textContent = "Sincronizado con tu cuenta.";
  }

  async function setUser(next) {
    onTheme(next?.user_metadata?.balance_theme, Boolean(next));
    if (user?.id === next?.id && next) {
      user = next;
      return;
    }
    const version = ++sessionVersion;
    user = next;
    onHouseholdSession(user?.id ?? null);
    active = false;
    dirty = false;
    revision = null;
    get("login").hidden = Boolean(user);
    get("cloud-options").hidden = !user;
    get("upload-local").hidden = true;
    get("download-cloud").hidden = true;
    get("email-alerts").disabled = true;
    get("storage-label").textContent = "Moneda ARS · Datos guardados en este navegador";
    if (!user) {
      status.textContent = "Iniciá sesión para sincronizar tus datos y activar el correo.";
      return;
    }
    status.textContent = "Buscando tus datos en Supabase…";
    const { data, error } = await fetchState(user.id);
    if (version !== sessionVersion) return;
    if (error) {
      status.textContent = "No se pudieron consultar tus datos en Supabase. Recargá para reintentar.";
      return;
    }
    if (data) {
      status.textContent = "Encontré datos en tu cuenta. Podés cargarlos en este navegador.";
      showChoices(true);
    } else {
      status.textContent = "Tu cuenta está vacía. Elegí si querés subir los datos de este navegador.";
      showChoices(false);
    }
  }

  async function sync() {
    if (!active || !user || syncing || !dirty || owner !== user.id) return;
    syncing = true;
    const version = sessionVersion;
    const id = user.id;
    const nextRevision = crypto.randomUUID();
    const state = read();
    dirty = false;
    let success = false;
    try {
      const result = revision
        ? await client.from("balance_accounts").update({ state, revision: nextRevision })
          .eq("user_id", id).eq("revision", revision).select("revision").maybeSingle()
        : await client.from("balance_accounts").insert({ user_id: id, state, revision: nextRevision }).select("revision").single();
      if (version !== sessionVersion) return;
      if (result.error && result.error.code !== "23505") throw result.error;
      if (!result.data) {
        active = false;
        status.textContent = "La nube tiene otra versión. Tus cambios siguen en este navegador.";
        showChoices(true);
        return;
      }
      revision = nextRevision;
      get("storage-label").textContent = "Moneda ARS · Datos guardados en este navegador y sincronizados con Supabase";
      status.textContent = "Sincronizado con tu cuenta.";
      success = true;
    } catch {
      if (version !== sessionVersion) return;
      dirty = true;
      status.textContent = "Guardado en este navegador. La sincronización se reintentará al recuperar la conexión o guardar otro cambio.";
    } finally {
      syncing = false;
      if (success || version !== sessionVersion) void sync();
    }
  }

  get("upload-local").onclick = () => {
    if (!user) return;
    owner = user.id;
    active = true;
    dirty = true;
    get("upload-local").hidden = true;
    get("email-alerts").disabled = false;
    void sync();
  };
  get("download-cloud").onclick = async () => {
    if (!user || !confirm("¿Cargar los datos de tu cuenta y reemplazar la copia de este navegador?")) return;
    const version = sessionVersion;
    const { data, error } = await fetchState(user.id);
    if (version !== sessionVersion) return;
    try {
      if (error || !data) throw new Error();
      applyCloud(data);
    } catch {
      toast("No se pudo recuperar la copia de Supabase.");
    }
  };
  get("login").onsubmit = async (event) => {
    event.preventDefault();
    const email = new FormData(event.target).get("email");
    const { error } = await client.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin } });
    status.textContent = error ? "No se pudo enviar el enlace de acceso." : "Revisá tu correo para entrar.";
  };
  get("logout").onclick = async () => {
    const { error } = await client.auth.signOut();
    if (error) toast("No se pudo cerrar la sesión.");
  };
  client.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => { void setUser(session?.user ?? null); }, 0);
  });
  window.addEventListener("online", sync);

  return {
    changed() { if (active) { dirty = true; void sync(); } },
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
