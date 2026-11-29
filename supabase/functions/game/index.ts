// TCG Isekaz — Edge Function "game": all the game rules run here, on the server.
// The browser never writes its progress: it asks for an action, the server applies the rules inside one
// database transaction and returns the new state. Secret needed for the Discord bonuses: DISCORD_BOT_TOKEN.
import { authenticate } from "./core/auth.ts";
import { isBusy } from "./core/db.ts";
import { GameError } from "./core/errors.ts";
import { CORS_HEADERS, json } from "./core/http.ts";
import { runAction } from "./core/pipeline.ts";
import { actions } from "./actions/index.ts";
import { isRecord, text } from "./utils/validation.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  try {
    const user = await authenticate(req);
    if (!user) return json({ ok: false, error: "unauthorized" }, 401);

    const parsed = await req.json().catch(() => null);
    const body = isRecord(parsed) ? parsed : {};
    const action = text(body.action);
    const handler = Object.hasOwn(actions, action) ? actions[action] : undefined;
    if (!handler) return json({ ok: false, error: "bad_request", message: "Action inconnue." });

    return json(await runAction(user, action, body, handler));
  } catch (e) {
    if (e instanceof GameError) return json({ ok: false, error: e.code, message: e.message });
    if (isBusy(e)) return json({ ok: false, error: "busy", message: "Ton compte est occupé, réessaie dans un instant." });
    console.error(e);
    return json({ ok: false, error: "server", message: "Erreur serveur, réessaie dans un instant." });
  }
});
