import fs from "node:fs/promises";
import path from "node:path";
import { get as getVercelBlob, put as putVercelBlob } from "@vercel/blob";
import { getConfig } from "../config";
import { getDb } from "../db";

let resolvedBlobAccess: "private" | "public" | null = null;
let warnedPublicFallback = false;
let warnedLocalBlobProd = false;

/**
 * Binary blob storage adapter:
 * 1. Vercel Blob (`BLOB_READ_WRITE_TOKEN`): defaults to private access when the store supports it
 *    (or respects FIRMA_BLOB_ACCESS=private|public).
 * 2. PostgreSQL (`DATABASE_URL` without `BLOB_READ_WRITE_TOKEN`): stores binaries privately inside
 *    the `firma_blobs` table (`pg://<key>`), ideal for Docker Compose or Postgres-only Vercel setups.
 * 3. Local dev: stores files in `.firma-data/blobs/<key>`.
 */
export async function saveBlob(
  key: string,
  data: Buffer | Uint8Array,
  contentType: string
): Promise<string> {
  const cfg = getConfig();
  const safeKey = key.replace(/^\/+/, "");
  if (safeKey.includes("..")) {
    throw new Error("Invalid blob storage key.");
  }

  if (cfg.blobToken) {
    const preferred: "private" | "public" =
      cfg.blobAccess !== "auto" ? cfg.blobAccess : resolvedBlobAccess || "private";

    try {
      const result = await putVercelBlob(safeKey, Buffer.from(data), {
        access: preferred,
        contentType,
        addRandomSuffix: true,
        token: cfg.blobToken,
      });
      resolvedBlobAccess = preferred;
      return result.url;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        cfg.blobAccess === "auto" &&
        preferred === "private" &&
        /public|private|access/i.test(msg)
      ) {
        if (!warnedPublicFallback) {
          warnedPublicFallback = true;
          console.warn(
            "[firma] Vercel Blob store is configured as public; falling back to public blob uploads. For private contract storage, use a private Vercel Blob store or omit BLOB_READ_WRITE_TOKEN to store binaries privately in PostgreSQL."
          );
        }
        const result = await putVercelBlob(safeKey, Buffer.from(data), {
          access: "public",
          contentType,
          addRandomSuffix: true,
          token: cfg.blobToken,
        });
        resolvedBlobAccess = "public";
        return result.url;
      }
      throw err;
    }
  }

  if (cfg.databaseUrl) {
    const db = getDb();
    if (db.saveBlob) {
      await db.saveBlob(safeKey, Buffer.from(data), contentType);
      return `pg://${safeKey}`;
    }
  }

  if (cfg.isVercel) {
    throw new Error(
      "Neither BLOB_READ_WRITE_TOKEN nor DATABASE_URL is configured. Attach PostgreSQL (and optionally Vercel Blob) in your Vercel project settings."
    );
  }

  if (cfg.ephemeralStorageWarning && !warnedLocalBlobProd) {
    warnedLocalBlobProd = true;
    console.warn(
      `[firma] WARNING: Saving PDF/signature binary to local disk (${cfg.localDataDir}/blobs) in production. Set DATABASE_URL or mount a persistent volume.`
    );
  }

  const root = path.resolve(process.cwd(), cfg.localDataDir, "blobs");
  const fullPath = path.resolve(root, safeKey);
  if (!fullPath.startsWith(root + path.sep)) {
    throw new Error("Invalid local blob storage path.");
  }
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, data);
  return `local://${safeKey}`;
}

export async function readBlob(storedKeyOrUrl: string): Promise<Buffer> {
  if (storedKeyOrUrl.startsWith("pg://")) {
    const key = storedKeyOrUrl.slice("pg://".length);
    const db = getDb();
    if (!db.readBlob) {
      throw new Error("PostgreSQL blob storage is unavailable on the current database adapter.");
    }
    const buf = await db.readBlob(key);
    if (!buf) {
      throw new Error(`Blob not found in PostgreSQL: ${key}`);
    }
    return buf;
  }

  if (storedKeyOrUrl.startsWith("http://") || storedKeyOrUrl.startsWith("https://")) {
    const cfg = getConfig();
    const isPrivateVercelUrl =
      storedKeyOrUrl.includes(".private.blob.vercel-storage.com") || cfg.blobAccess === "private";

    if (isPrivateVercelUrl && cfg.blobToken) {
      const res = await getVercelBlob(storedKeyOrUrl, {
        access: "private",
        token: cfg.blobToken,
        useCache: false,
      });
      if (!res || !res.stream) {
        throw new Error(`Private blob not found: ${storedKeyOrUrl}`);
      }
      return Buffer.from(await new Response(res.stream).arrayBuffer());
    }

    const res = await fetch(storedKeyOrUrl, { cache: "no-store" });
    if (!res.ok) {
      if ((res.status === 401 || res.status === 403) && cfg.blobToken) {
        const priv = await getVercelBlob(storedKeyOrUrl, {
          access: "private",
          token: cfg.blobToken,
          useCache: false,
        });
        if (priv && priv.stream) {
          return Buffer.from(await new Response(priv.stream).arrayBuffer());
        }
      }
      throw new Error(`Failed to fetch blob (${res.status}): ${storedKeyOrUrl}`);
    }
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  }

  const cfg = getConfig();
  const rel = storedKeyOrUrl.replace(/^local:\/\//, "");
  const root = path.resolve(process.cwd(), cfg.localDataDir, "blobs");
  const fullPath = path.resolve(root, rel);
  if (!fullPath.startsWith(root + path.sep)) {
    throw new Error("Invalid local blob storage path.");
  }
  return fs.readFile(fullPath);
}
