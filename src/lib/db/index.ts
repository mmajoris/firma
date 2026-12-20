import { getConfig } from "../config";
import type { FirmaDatabase } from "./interface";
import { LocalFirmaDatabase } from "./local";
import { PostgresFirmaDatabase } from "./postgres";

let dbInstance: FirmaDatabase | null = null;
let warnedLocalProd = false;

export function getDb(): FirmaDatabase {
  if (dbInstance) return dbInstance;

  const cfg = getConfig();
  if (cfg.databaseUrl) {
    dbInstance = new PostgresFirmaDatabase(cfg.databaseUrl);
    return dbInstance;
  }

  if (cfg.isVercel) {
    throw new Error(
      "DATABASE_URL (or POSTGRES_URL) is not configured. Attach a Neon / PostgreSQL database in your Vercel project settings."
    );
  }

  if (cfg.ephemeralStorageWarning && !warnedLocalProd) {
    warnedLocalProd = true;
    console.warn(
      `[firma] WARNING: NODE_ENV=production without DATABASE_URL — storing records in local disk (${cfg.localDataDir}). Mount a persistent volume or set DATABASE_URL so signed contracts are not lost on container restart.`
    );
  }

  dbInstance = new LocalFirmaDatabase(cfg.localDataDir);
  return dbInstance;
}

export type { FirmaDatabase };
