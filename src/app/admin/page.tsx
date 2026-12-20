import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { AdminConsole } from "@/components/AdminConsole";
import { getConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

export default function AdminPage() {
  if (getConfig().isStatelessDemo) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#f5f5f3] px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-xs">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-base font-semibold text-slate-900">
            Admin Console Disabled on Public Demo
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            This public demo runs completely statelessly with no database. Deploy your own
            self-hosted Firma instance with PostgreSQL to use the Admin Console.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <Link
              href="/demo"
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Open Live Signing Demo
            </Link>
            <Link
              href="/#mcp"
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Public MCP Sandbox
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <AdminConsole />;
}
