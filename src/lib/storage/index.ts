import fs from "node:fs/promises";
import path from "node:path";
import { put } from "@vercel/blob";
import { getConfig } from "../config";

/**
 * Binary blob storage adapter:
 * - Production (Vercel): uses Vercel Blob (`BLOB_READ_WRITE_TOKEN`).
 * - Local dev: stores files in `.firma-data/blobs/<key>`.
 */
export async function saveBlob(
  key: string,
  data: Buffer | Uint8Array,
  contentType: string
): Promise<string> {
  const cfg = getConfig();
  const safeKey = key.replace(/^\/+/, "");

  if (cfg.blobToken) {
    const result = await put(safeKey, Buffer.from(data), {
      access: "public",
      contentType,
      addRandomSuffix: true,
      token: cfg.blobToken,
    });
    return result.url;
  }

  if (cfg.isVercel) {
    throw new Error(
      "BLOB_READ_WRITE_TOKEN is not configured. Attach a Vercel Blob store in your Vercel project settings."
    );
  }

  const root = path.resolve(process.cwd(), cfg.localDataDir, "blobs");
  const fullPath = path.join(root, safeKey);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, data);
  return `local://${safeKey}`;
}

export async function readBlob(storedKeyOrUrl: string): Promise<Buffer> {
  if (storedKeyOrUrl.startsWith("http://") || storedKeyOrUrl.startsWith("https://")) {
    const res = await fetch(storedKeyOrUrl, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`Failed to fetch blob (${res.status}): ${storedKeyOrUrl}`);
    }
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  }

  const cfg = getConfig();
  const rel = storedKeyOrUrl.replace(/^local:\/\//, "");
  const fullPath = path.resolve(process.cwd(), cfg.localDataDir, "blobs", rel);
  return fs.readFile(fullPath);
}
