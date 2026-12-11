import path from "path";
import crypto from "crypto";
import { isAdmin, getAdmin, adminCanAccess, getUserById, addMessage, emit, userCh, ADMIN_CH, userOnline, emitToAdmins } from "@/lib/db";
import { storeUpload } from "@/lib/media";
import { remote, remoteOn } from "@/lib/remote";
import { b2On, b2PublicUrl } from "@/lib/storage";

export const dynamic = "force-dynamic";

const LIMITS = { image: 5 * 1024 * 1024, video: 50 * 1024 * 1024, audio: 15 * 1024 * 1024, doc: 20 * 1024 * 1024 };
const EXT = {
  "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
  "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov",
  "audio/webm": ".webm", "audio/ogg": ".ogg", "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/wav": ".wav",
};

export async function POST(req) {
  if (!(await isAdmin())) return Response.json({ success: false }, { status: 401 });
  const fd = await req.formData();
  const file = fd.get("file");
  const kind = String(fd.get("kind") || "image");
  const userId = Number(fd.get("userId"));
  const admin = await getAdmin();
  const target = await getUserById(userId);
  if (!admin || !adminCanAccess(admin, target)) return Response.json({ success: false, error: "Not your user" }, { status: 403 });
  const caption = String(fd.get("caption") || "").trim();
  const storedName = String(fd.get("stored_name") || "");
  const provider = String(fd.get("provider") || "");
  if (!userId || (!storedName && (!file || typeof file.arrayBuffer !== "function"))) {
    return Response.json({ success: false, error: "Bad request" }, { status: 400 });
  }
  let url;
  if (storedName) {
    // file already went browser -> storage via signed URL; the URL is ALWAYS
    // derived server-side — never trust a client-sent URL
    if (provider === "b2") {
      if (!b2On || !/^[\w-]+\/[\da-f]{24}\.[a-z0-9]{1,10}$/i.test(storedName)) {
        return Response.json({ success: false, error: "Bad stored_name" }, { status: 400 });
      }
      url = b2PublicUrl(storedName);
    } else {
      if (!remoteOn || !/^[\da-f]{24}\.[a-z0-9]{1,10}$/i.test(storedName)) {
        return Response.json({ success: false, error: "Bad stored_name" }, { status: 400 });
      }
      url = await remote.publicUrl(storedName);
    }
  } else {
    if (file.size > (LIMITS[kind] || LIMITS.image)) {
      return Response.json({ success: false, error: "File too large" }, { status: 400 });
    }
    const ext = EXT[file.type] || path.extname(file.name || "").toLowerCase() || ".bin";
    const name = crypto.randomBytes(12).toString("hex") + ext;
    url = await storeUpload(name, Buffer.from(await file.arrayBuffer()), file.type || "application/octet-stream");
  }
  if (!url) return Response.json({ success: false, error: "Upload failed" }, { status: 500 });

  const docName = String(fd.get("doc_name") || file?.name || "file");
  const docSize = Number(fd.get("doc_size")) || file?.size || 0;
  const online = await userOnline(userId);
  const m = await addMessage(userId, {
    sender: "admin",
    username: "support",
    message: kind === "doc" ? JSON.stringify({ doc: { url, name: docName, size: docSize }, caption }) : caption,
    type: kind === "doc" ? "doc" : "text",
    image: kind === "image" ? url : null,
    video_file: kind === "video" ? url : null,
    audio_file: kind === "audio" ? url : null,
    reply_to: fd.get("reply_to") ? JSON.parse(fd.get("reply_to")) : null,
    is_delivered: online ? 1 : 0,
  });
  m.is_delivered = online ? 1 : 0;
  emit(userCh(userId), "message", { message: m });
  emitToAdmins(await getUserById(userId), "message", { userId, message: m });
  if (m.is_delivered) {
    emit(userCh(userId), "delivered", { ids: [m.id] });
    emit(ADMIN_CH, "delivered", { userId, ids: [m.id] });
  }
  return Response.json({ success: true, message: m });
}
