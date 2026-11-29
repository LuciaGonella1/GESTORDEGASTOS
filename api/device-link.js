import { createClient } from "@supabase/supabase-js";

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") return response.status(405).end();

  const authorization = request.headers.authorization;
  const token = typeof authorization === "string" && authorization.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return response.status(401).end();

  const { VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!VITE_SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return response.status(503).end();

  const service = createClient(VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await service.auth.getUser(token);
  const user = data?.user;
  if (error || !user) return response.status(401).end();

  const slot = await service.rpc("balance_device_link_slot", { actor: user.id });
  if (slot.error) return response.status(502).end();
  if (!slot.data) return response.status(429).end();

  let email = user.email;
  if (!email && user.is_anonymous) {
    email = user.id + "@balance-device.invalid";
    const upgraded = await service.auth.admin.updateUserById(user.id, { email, email_confirm: true });
    if (upgraded.error) return response.status(502).end();
  } else if (!email || !user.email_confirmed_at) {
    return response.status(403).end();
  }

  const link = await service.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error || link.data?.user?.id !== user.id || !link.data?.properties?.hashed_token) {
    return response.status(502).end();
  }
  return response.status(200).json({ code: link.data.properties.hashed_token });
}
