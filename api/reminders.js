import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { occurrences, reminderEntries } from "../ledger.js";

const appTime = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });
const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" });

function authorized(header, secret) {
  if (!secret || typeof header !== "string") return false;
  const supplied = Buffer.from(header);
  const expected = Buffer.from("Bearer " + secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function emailReminder(account, today, configuration) {
  const { records, settings } = account.state;
  const lead = Number(settings.lead);
  const expenses = reminderEntries(occurrences(records), today, Number.isInteger(lead) && lead >= 0 && lead <= 30 ? lead : 7);
  if (!expenses.length) return false;
  const lines = expenses.slice(0, 20).map((entry) => [
    entry.date,
    entry.title + (entry.count > 1 ? " (cuota " + (entry.index + 1) + "/" + entry.count + ")" : ""),
    money.format(entry.remaining / 100),
  ].join(" · "));
  const extra = expenses.length > lines.length ? "\n\nHay más pagos pendientes en Balance." : "";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + configuration.RESEND_API_KEY,
      "Content-Type": "application/json",
      "Idempotency-Key": "balance-reminder/" + account.user_id + "/" + today,
    },
    body: JSON.stringify({
      from: configuration.REMINDER_FROM_EMAIL,
      to: [account.email],
      subject: "Balance · Pagos por revisar",
      text: "Estos son tus próximos pagos y vencimientos atrasados:\n\n" + lines.join("\n") + extra +
        "\n\nPodés desactivar este correo desde Ajustes en Balance.",
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("Email delivery failed");
  return true;
}

export default async function handler(request, response) {
  if (request.method !== "GET") return response.status(405).end();
  const configuration = process.env;
  if (!authorized(request.headers.authorization, configuration.CRON_SECRET)) return response.status(401).end();
  const { VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY, REMINDER_FROM_EMAIL } = configuration;
  if (!VITE_SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !RESEND_API_KEY || !REMINDER_FROM_EMAIL) {
    return response.status(503).json({ error: "Reminder service is not configured" });
  }
  const client = createClient(VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const today = appTime.format(new Date());
  let cursor = null;
  let sent = 0;
  let failed = 0;
  while (true) {
    const { data, error } = await client.rpc("balance_reminder_accounts", { after_user: cursor });
    if (error) return response.status(502).json({ sent, failed, error: "Account query failed" });
    for (const account of data) {
      try {
        if (await emailReminder(account, today, configuration)) sent++;
      } catch {
        failed++;
      }
    }
    if (data.length < 100) break;
    cursor = data.at(-1).user_id;
  }
  return response.status(failed ? 502 : 200).json({ sent, failed });
}
