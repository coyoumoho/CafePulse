// Persistent local media storage for CafePulse.
//
// WHY THIS EXISTS (the media-persistence fix):
// uploads used to be written into `public/uploads/`. That directory is a
// BUILD-TIME SNAPSHOT — with `output: "standalone"` the build script copies
// `public/` into `.next/standalone/` once at build time, so any file written
// there at runtime disappears on the next rebuild and every DB row pointing
// at `/uploads/<file>` turns into a 404.
//
// The robust fix: files are stored in `<project-root>/uploads/` — a plain
// workspace directory that survives dev restarts AND production rebuilds
// (exactly like `db/custom.db`), and are served through the API route
// `/api/media/[name]` which reads from disk on every request. No build
// snapshot is involved, no external cloud credentials are required, and the
// stored URL is a stable relative path.

import path from "path";
import { existsSync } from "fs";

/**
 * Resolves the true project root, robust across run modes:
 * - `next dev` / `next start`  → cwd IS the project root.
 * - standalone server started from `.next/standalone` → root is two levels up.
 */
export function projectRoot(): string {
  const cwd = process.cwd();
  if (existsSync(path.join(cwd, "package.json"))) return cwd;
  const up = path.join(cwd, "..", "..");
  if (existsSync(path.join(up, "package.json"))) return up;
  return cwd;
}

/**
 * Canonical, persistent uploads directory (overridable via UPLOADS_DIR for
 * deployments that mount a dedicated volume).
 */
export function uploadsDir(): string {
  return process.env.UPLOADS_DIR
    ? path.resolve(process.env.UPLOADS_DIR)
    : path.join(projectRoot(), "uploads");
}

/**
 * Legacy pre-fix storage location — still read as a fallback so menu items
 * saved before the migration keep rendering.
 */
export function legacyUploadsDir(): string {
  return path.join(projectRoot(), "public", "uploads");
}

/**
 * Strict, traversal-proof filename pattern for stored media.
 * Uploads are always named `<16 hex chars>.<ext>` (see POST /api/uploads).
 */
export const MEDIA_FILENAME_RE = /^[0-9a-f]{16}\.(png|jpg|webp|gif)$/;

/** Allowed MIME types → normalized file extension (upload route). */
export const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** Allowed filename extensions → normalized extension (upload route). */
export const NAME_EXT: Record<string, string> = {
  png: "png",
  jpg: "jpg",
  jpeg: "jpg",
  webp: "webp",
  gif: "gif",
};

/** Extension → Content-Type (media serving route). */
export const EXT_CONTENT_TYPE: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};
