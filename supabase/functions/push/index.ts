import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "jsr:@supabase/server@1";

// Sends queued FOMO notifications to iPhones through Apple's push service.
// The database nudges this function whenever it queues something; it takes no input and returns only counts,
// so calling it by hand does nothing except send what is already waiting. Turn off "Verify JWT" for it.
// Needs four secrets: APNS_KEY (the .p8 text), APNS_KEY_ID, APNS_TEAM_ID, APNS_TOPIC (the app's bundle id).
const b64url = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = ""; for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

// Apple wants a short-lived token signed with the push key. One token is good for an hour; reuse it across sends.
let cached: { token: string; at: number } | null = null;
async function appleToken(): Promise<string> {
  if (cached && Date.now() - cached.at < 40 * 60 * 1000) return cached.token;
  const pem = (Deno.env.get("APNS_KEY") ?? "").replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64url(JSON.stringify({ alg: "ES256", kid: Deno.env.get("APNS_KEY_ID") }));
  const claims = b64url(JSON.stringify({ iss: Deno.env.get("APNS_TEAM_ID"), iat: Math.floor(Date.now() / 1000) }));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(`${head}.${claims}`));
  cached = { token: `${head}.${claims}.${b64url(sig)}`, at: Date.now() };
  return cached.token;
}

// One notification to one phone. TestFlight and App Store builds use Apple's main service; a build run straight from Xcode uses the sandbox,
// so a phone the main service does not recognise is tried there once.
async function send(device: string, title: string, body: string, kind: string): Promise<"ok" | "gone" | "failed"> {
  const payload = JSON.stringify({ aps: { alert: { title, body }, sound: "default", "thread-id": kind }, kind });
  for (const host of ["api.push.apple.com", "api.sandbox.push.apple.com"]) {
    const r = await fetch(`https://${host}/3/device/${device}`, {
      method: "POST", body: payload,
      headers: { authorization: `bearer ${await appleToken()}`, "apns-topic": Deno.env.get("APNS_TOPIC")!, "apns-push-type": "alert", "apns-priority": "10" },
    });
    if (r.ok) return "ok";
    const reason = ((await r.json().catch(() => ({}))) as { reason?: string }).reason ?? "";
    if (reason === "BadDeviceToken" && host === "api.push.apple.com") continue;       // maybe a sandbox phone
    if (r.status === 410 || reason === "Unregistered" || reason === "BadDeviceToken") return "gone";
    console.error("apns", r.status, reason);
    return "failed";
  }
  return "gone";
}

// auth "none": anyone may call it, because it takes no input and only sends what the database has already queued.
export default {
  fetch: withSupabase({ auth: "none" }, async (_req, ctx) => {
    try {
      const db = ctx.supabaseAdmin;
      const { data: waiting, error } = await db.from("push_outbox").select("id,user_id,kind,title,body,created_at").is("sent_at", null).order("id").limit(100);
      if (error) throw error;
      if (!waiting || waiting.length === 0) return Response.json({ sent: 0, waiting: 0 });
      const users = [...new Set(waiting.map((w) => w.user_id))];
      const { data: devices } = await db.from("devices").select("id,user_id,push_token").not("push_token", "is", null).in("user_id", users);
      let sent = 0;
      for (const w of waiting) {
        // Anything older than two hours is news nobody needs any more: mark it done without sending.
        if (Date.now() - new Date(w.created_at).getTime() < 2 * 3600 * 1000) {
          for (const d of (devices ?? []).filter((x) => x.user_id === w.user_id)) {
            const res = await send(d.push_token, w.title, w.body, w.kind);
            if (res === "ok") sent++;
            if (res === "gone") await db.from("devices").update({ push_token: null }).eq("id", d.id);
          }
        }
        await db.from("push_outbox").update({ sent_at: new Date().toISOString() }).eq("id", w.id);
      }
      return Response.json({ sent, waiting: waiting.length });
    } catch (e) {
      console.error(e);
      return Response.json({ error: "failed" }, { status: 500 });
    }
  }),
};
