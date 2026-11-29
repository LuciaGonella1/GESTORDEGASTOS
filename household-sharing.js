export function connectHouseholdSharing({ get, element, toast, call, readLocal, changed }) {
  let user = null;
  let snapshot = null;
  let busy = false;
  let version = 0;
  let failed = false;
  const invite = get("household-invite");
  const remove = get("household-unshare");
  const refreshButton = get("household-refresh");

  function list() { return snapshot?.list ?? null; }

  function render() {
    const shared = list();
    invite.hidden = !user || !snapshot || Boolean(shared && (!shared.is_owner || shared.has_partner || shared.invited_email));
    remove.hidden = !shared || (shared.is_owner && !shared.has_partner && !shared.invited_email);
    remove.textContent = !shared?.is_owner ? "Salir de la lista" : shared.has_partner ? "Quitar acceso" : "Cancelar invitación";
    refreshButton.hidden = !user;
    for (const button of [invite.querySelector("button"), remove, refreshButton]) button.disabled = busy;
    let message = "Iniciá sesión en Ajustes para invitar a otra persona.";
    if (user) {
      if (!snapshot) message = failed ? "No pudimos comprobar la lista compartida. Tocá Actualizar lista."
        : "Buscando tu lista compartida…";
      else if (shared?.has_partner) message = "Lista compartida activa. Cada persona conserva su propio Gestor.";
      else if (shared?.invited_email) message = "Invitación para " + shared.invited_email +
        ". La otra persona puede aceptarla desde Cosas del hogar después de iniciar sesión.";
      else if (shared) message = "Tu lista está guardada en la nube y podés invitar a otra persona.";
      else message = "Invitá por correo. La invitación aparecerá en Cosas del hogar al iniciar sesión.";
    }
    if (snapshot && failed) message += " No se pudo conectar con la nube. Tocá Actualizar lista.";
    const status = get("household-sharing-status");
    if (status.textContent !== message) status.textContent = message;
    get("household-invitations").replaceChildren(...(snapshot?.invitations ?? []).map((invitation) => {
      const row = element("div", undefined, "alert");
      const button = element("button", "Aceptar");
      button.disabled = busy;
      button.onclick = () => {
        if (confirm("¿Usar la lista compartida? Tu lista de este navegador quedará guardada.")) {
          void request("accept", invitation.id);
        }
      };
      row.append(element("span", "Invitación de " + invitation.from), button);
      return row;
    }));
  }

  async function request(action, target, data, expected, quiet = false) {
    if (!user || busy) return false;
    const requestVersion = version;
    busy = true;
    if (!quiet) render();
    try {
      const next = await call(action, target, data, expected);
      if (requestVersion !== version) return false;
      const modified = JSON.stringify(snapshot) !== JSON.stringify(next);
      snapshot = next;
      failed = false;
      if (modified) changed();
      return true;
    } catch (error) {
      if (requestVersion !== version) return false;
      failed = true;
      if (!quiet) toast(error.code === "40001" ? "La lista cambió. Actualizala antes de volver a guardar."
        : "No se pudo completar la acción en la lista compartida.");
      return false;
    } finally {
      if (requestVersion === version) {
        busy = false;
        if (!quiet || failed || !snapshot) render();
      }
    }
  }

  invite.onsubmit = async (event) => {
    event.preventDefault();
    if (!confirm("¿Compartir los artículos y presupuestos de Hogar con este correo?")) return;
    const email = new FormData(invite).get("email").trim();
    if (await request("invite", email, readLocal())) invite.reset();
  };
  remove.onclick = () => {
    const shared = list();
    if (confirm(shared.is_owner ? "¿Quitar el acceso de la otra persona?" : "¿Salir de la lista compartida?")) {
      void request(shared.is_owner ? "revoke" : "leave", shared.id);
    }
  };
  refreshButton.onclick = () => request("read");
  return {
    list,
    render,
    canWrite: () => !user || Boolean(snapshot),
    refresh: () => request("read", undefined, undefined, undefined, true),
    save: (data, expected) => request("save", list().id, data, expected),
    session(id) {
      if (id === user) return;
      user = id;
      version++;
      snapshot = null;
      failed = false;
      busy = false;
      changed();
      if (user) void request("read");
    },
  };
}
