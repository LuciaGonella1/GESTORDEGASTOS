const fragmentKey = "balance-device";

function parseCode(input) {
  let value = input.trim();
  if (value.startsWith("https://") || value.startsWith("http://")) {
    const url = new URL(value);
    if (url.origin !== location.origin) return "";
    value = new URLSearchParams(url.hash.slice(1)).get(fragmentKey) ?? "";
  }
  return /^[A-Za-z0-9_-]{32,128}$/.test(value) ? value : "";
}

export function connectDeviceLink({ client, get, ready, joining }) {
  const status = get("device-link-status");
  const create = get("generate-device-link");
  const form = get("link-device-form");
  const input = get("device-code");
  let busy = false;

  function reset() {
    input.value = "";
    get("device-code-panel").hidden = true;
  }

  function setBusy(value) {
    busy = value;
    create.disabled = value;
    form.querySelector("button").disabled = value;
  }

  async function waitUntilSynced(id) {
    for (let attempt = 0; attempt < 48; attempt++) {
      if (!get("merge-device").hidden) {
        throw new Error("Elegí cómo combinar tus datos antes de generar un enlace.");
      }
      if (ready(id)) return;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("Balance todavía está sincronizando. Esperá a que termine y volvé a intentar.");
  }

  async function link(value) {
    if (busy) return;
    let token_hash;
    try { token_hash = parseCode(value); } catch { token_hash = ""; }
    if (!token_hash) {
      status.textContent = "Pegá el código o el enlace que generaste en el otro dispositivo.";
      return;
    }
    setBusy(true);
    reset();
    status.textContent = "Vinculando este dispositivo…";
    joining(true);
    try {
      const { error } = await client.auth.verifyOtp({ type: "magiclink", token_hash });
      if (error) throw error;
      form.reset();
      status.textContent = "Dispositivo vinculado. Balance está cargando la información de tu cuenta.";
    } catch {
      joining(false);
      status.textContent = "El código no es válido, ya se usó o venció. Generá otro en el dispositivo que tiene tus datos.";
    } finally { setBusy(false); }
  }

  create.onclick = async () => {
    if (busy) return;
    setBusy(true);
    reset();
    status.textContent = "Preparando tu copia y el enlace…";
    try {
      const current = await client.auth.getSession();
      let session = current.data.session;
      if (!session) {
        const started = await client.auth.signInAnonymously();
        if (started.error || !started.data.session) throw new Error("No se pudo iniciar la sincronización. Volvé a intentar.");
        session = started.data.session;
      }
      await waitUntilSynced(session.user.id);
      const response = await fetch("/api/device-link", {
        method: "POST",
        headers: { Authorization: "Bearer " + session.access_token },
      });
      if (response.status === 429) throw new Error("Esperá unos segundos antes de generar otro enlace.");
      if (!response.ok) throw new Error("No se pudo generar el enlace. Volvé a intentar.");
      const { code } = await response.json();
      input.value = code;
      get("device-code-panel").hidden = false;
      status.textContent = "Abrí el enlace en el otro dispositivo o pegá el código desde Balance.";
    } catch (error) {
      status.textContent = error.message || "No se pudo conectar. Volvé a intentar.";
    } finally { setBusy(false); }
  };

  async function copy(value, message) {
    if (!input.value) return;
    try {
      await navigator.clipboard.writeText(value);
      status.textContent = message;
    } catch {
      input.focus();
      input.select();
      status.textContent = "Seleccioná y copiá el código para pegarlo en el otro dispositivo.";
    }
  }

  get("copy-device-code").onclick = () => copy(input.value, "Código copiado.");
  get("copy-device-link").onclick = () => {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set("conectar", "1");
    url.hash = new URLSearchParams([[fragmentKey, input.value]]).toString();
    return copy(url.href, "Enlace copiado.");
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    void link(new FormData(form).get("code"));
  };

  get("device-pairing").hidden = false;
  const params = new URLSearchParams(location.hash.slice(1));
  if (params.has(fragmentKey)) {
    const token = params.get(fragmentKey);
    history.replaceState(history.state, "", location.pathname + location.search);
    form.elements.namedItem("code").value = token;
    status.textContent = "Si generaste este enlace en tu otro dispositivo, tocá Vincular este dispositivo.";
  }

  return { reset };
}
