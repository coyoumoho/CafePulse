import { NextResponse } from "next/server";
import { readFile } from "fs/promises";
import path from "path";
import {
  EXT_CONTENT_TYPE,
  MEDIA_FILENAME_RE,
  legacyUploadsDir,
  uploadsDir,
} from "@/lib/storage";

// GET /api/media/[name] — serves a stored menu-item image.
//
// Public (NO auth): these images must render for GUESTS on the customer QR
// menu and on the kitchen display, not just for signed-in staff.
//
// The file is read from the persistent `<project-root>/uploads/` directory on
// every request — never from a build snapshot — so images uploaded at runtime
// survive dev restarts and production rebuilds. Files uploaded before this
// fix (stored under `public/uploads/`) are still served through the legacy
// fallback.
//
//   404 unknown/invalid name (path traversal is impossible: the name must
//       match the strict 16-hex + known-extension pattern)

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ name: string }> }
): Promise<Response> {
  const { name } = await params;

  // Strict validation — rejects traversal ("../"), weird extensions,
  // uppercase, anything not produced by POST /api/uploads.
  if (!MEDIA_FILENAME_RE.test(name)) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const ext = name.split(".")[1] as keyof typeof EXT_CONTENT_TYPE;
  const contentType = EXT_CONTENT_TYPE[ext] ?? "application/octet-stream";

  // Canonical persistent dir first, then the legacy pre-fix location.
  const candidates = [path.join(uploadsDir(), name), path.join(legacyUploadsDir(), name)];

  for (const filePath of candidates) {
    const buffer = await readFile(filePath).catch(() => null);
    if (buffer) {
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": contentType,
          // Filenames are unique per upload → aggressive, immutable caching
          // is always safe and keeps the QR menu snappy on refills.
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }
  }

  return NextResponse.json({ error: "Not found." }, { status: 404 });
}
