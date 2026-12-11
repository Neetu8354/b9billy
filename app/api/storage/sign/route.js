import path from "path";
import crypto from "crypto";
import { isAdmin, getUser } from "@/lib/db";
import { remote, remoteOn } from "@/lib/remote";
import { b2On, b2SignUpload, VIDEO_LIMIT_B2 } from "@/lib/storage";

export const dynamic = "force-dynamic";

const LIMITS = { image: 5 * 1024 * 1024, video: 50 * 1024 * 1024, audio: 15 * 1024 * 1024, doc: 20 * 1024 * 1024 };
const EXT = {
  "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
  "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov",
  "audio/webm": ".webm", "audio/ogg": ".ogg", "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/wav": ".wav",
};

/* Mints a signed PUT URL so the browser uploads straight to storage — video
   goes to B2 when configured, everything else to Supabase. When no remote
   storage exists the client falls back to the multipart send-media path. */
export async function POST(req) {
  const authed = (await isAdmin()) || (await getUser());
  if (!authed) return Response.json({ success: false }, { status: 401 });
  let b = {};
  try { b = await req.json(); } catch {}
  const kind = String(b.kind || "");
  const mime = String(b.mime || "application/octet-stream");
  const size = Number(b.size) || 0;
  if (!LIMITS[kind]) return Response.json({ success: false, error: "Bad kind" }, { status: 400 });
  const limit = kind === "video" && b2On ? VIDEO_LIMIT_B2 : LIMITS[kind];
  if (!size || size > limit) return Response.json({ success: false, error: "File too large" }, { status: 400 });
  const ext = EXT[mime] || path.extname(String(b.name || "")).toLowerCase() || ".bin";
  const name = crypto.randomBytes(12).toString("hex") + ext;
  if (kind === "video" && b2On) {
    const s = b2SignUpload(name, mime);
    if (!s) return Response.json({ success: false, error: "Sign failed" }, { status: 500 });
    return Response.json({ success: true, provider: "b2", signedUrl: s.signedUrl, name: s.name });
  }
  if (!remoteOn) return Response.json({ success: true, local: true });
  const s = await remote.signUpload(name);
  if (!s?.signedUrl) return Response.json({ success: false, error: "Sign failed" }, { status: 500 });
  return Response.json({ success: true, signedUrl: s.signedUrl, name });
}
