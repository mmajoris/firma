import { getConfig } from "../config";
import type { FirmaDatabase } from "./interface";
import { LocalFirmaDatabase } from "./local";
import { PostgresFirmaDatabase } from "./postgres";

let dbInstance: FirmaDatabase | null = null;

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

  dbInstance = new LocalFirmaDatabase(cfg.localDataDir);
  return dbInstance;
}

export type { FirmaDatabase };
