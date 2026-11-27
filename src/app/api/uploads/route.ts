import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { MIME_EXT, NAME_EXT, uploadsDir } from "@/lib/storage";

// POST /api/uploads — image upload for menu item photos.
//
// Deliberately NOT under /api/tenant/*: the edge middleware pre-gate cannot
// parse multipart FormData (Edge runtime), so this route guards itself with
// withAuth (menu:write + tenant membership) instead.
//
// PERSISTENCE FIX: the file is written to `<project-root>/uploads/` — a
// persistent workspace directory that survives dev restarts and production
// rebuilds — and served by GET /api/media/[name], which reads from disk on
// every request. The old behaviour (writing into the build-time-snapshotted
// `public/uploads/`) silently broke every image after a rebuild.

const MAX_BYTES = 4 * 1024 * 1024; // 4 MB

function isUploadFile(value: FormDataEntryValue | null): value is File {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as File).arrayBuffer === "function" &&
    typeof (value as File).size === "number"
  );
}

export const POST = withAuth({ permission: "menu:write", requireTenant: true }, async (req) => {
  try {
    const form = await req.formData().catch(() => null);
    const file = form?.get("file") ?? null;

    if (!form || !isUploadFile(file)) {
      return jsonError("Expected a multipart form with a 'file' field.", 400);
    }

    // Resolve the extension from the MIME type, falling back to the filename.
    let ext = MIME_EXT[file.type?.toLowerCase() ?? ""] ?? null;
    if (!ext && typeof file.name === "string") {
      const suffix = file.name.split(".").pop()?.toLowerCase() ?? "";
      ext = NAME_EXT[suffix] ?? null;
    }
    if (!ext) {
      return jsonError("Only PNG, JPG, WebP or GIF images are allowed.", 400);
    }

    if (file.size <= 0) {
      return jsonError("The uploaded file is empty.", 400);
    }
    if (file.size > MAX_BYTES) {
      return jsonError("Image is too large — the limit is 4 MB.", 413);
    }

    // 16 hex chars — matches the strict serving pattern in /api/media/[name].
    const name = `${randomBytes(8).toString("hex")}.${ext}`;
    const dir = uploadsDir();
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, name), Buffer.from(await file.arrayBuffer()));

    // Relative URL — resolves correctly on every origin/host the café uses.
    return NextResponse.json({ url: `/api/media/${name}` }, { status: 201 });
  } catch (err) {
    console.error("[uploads POST] failed", err);
    return jsonError("Failed to upload image.", 500);
  }
});
