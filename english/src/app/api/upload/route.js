import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { deleteUploadedFile } from "./storage";
import { cacheOwner } from "../session/owner";

const UPLOAD_DIR = path.join(os.tmpdir(), "vocab_uploads");
const MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours

function ensureDirAndCleanup() {
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    return;
  }
  try {
    const now = Date.now();
    const files = fs.readdirSync(UPLOAD_DIR);
    for (const f of files) {
      const p = path.join(UPLOAD_DIR, f);
      const stat = fs.statSync(p);
      if (now - stat.mtimeMs > MAX_AGE_MS) {
        fs.unlinkSync(p);
      }
    }
  } catch {}
}

export async function POST(request) {
  try {
    const formData = await request.formData();
    const file = formData.get("file") || formData.get("image");
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: "Không tìm thấy file ảnh" }, { status: 400 });
    }

    const idempotencyKey = request.headers.get("Idempotency-Key");
    let owner;
    let ext;
    if (idempotencyKey !== null) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
        return NextResponse.json({ error: "Invalid Idempotency-Key" }, { status: 400 });
      }
      owner = cacheOwner(request);
      if (!owner) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
      if (file.size > 25 * 1024 * 1024) {
        return NextResponse.json({ error: "Image exceeds 25MiB limit" }, { status: 413 });
      }
      const mimeExt = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
      ext = mimeExt[file.type];
      if (!ext) return NextResponse.json({ error: "Unsupported image type" }, { status: 415 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    ensureDirAndCleanup();
    if (idempotencyKey !== null) {
      const digest = crypto.createHash("sha256").update(owner).update("\0").update(idempotencyKey.toLowerCase()).update("\0").update(buffer).digest("hex");
      const uuid = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
      const id = `${uuid}${ext}`;
      const dest = path.join(UPLOAD_DIR, id);
      try {
        fs.writeFileSync(dest, buffer, { flag: "wx" });
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
      }
      return NextResponse.json({ ok: true, id, size: buffer.length, name: file.name, type: file.type });
    }

    const rawExt = path.extname(file.name || "") || ".jpg";
    ext = rawExt.toLowerCase().startsWith(".") ? rawExt.toLowerCase() : `.${rawExt.toLowerCase()}`;
    const id = `${crypto.randomUUID()}${ext}`;
    const dest = path.join(UPLOAD_DIR, id);
    fs.writeFileSync(dest, buffer);

    return NextResponse.json({
      ok: true,
      id,
      size: buffer.length,
      name: file.name,
      type: file.type || "image/jpeg",
    });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (id) {
      deleteUploadedFile(id);
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
