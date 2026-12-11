"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, ShieldOff } from "lucide-react";

export function ConnectionActions({ connectionId, status }: { connectionId: string; status: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (status === "revoked") {
    return <span className="text-[10px] text-slate-600">Credentials invalidated</span>;
  }

  async function revoke() {
    if (!window.confirm("Revoke this endpoint? Incoming webhooks and storefront tracking will stop. Existing event history will be preserved.")) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/integrations/webhooks/${connectionId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" }
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not revoke connection.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not revoke connection.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      {error && <span role="alert" className="text-[10px] text-rose-300">{error}</span>}
      <button type="button" onClick={revoke} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300/15 px-2.5 py-1.5 text-[10px] text-rose-200/80 hover:border-rose-300/35 hover:text-rose-100 disabled:opacity-50" aria-label="Revoke connection">
        {busy ? <LoaderCircle size={12} className="animate-spin"/> : <ShieldOff size={12}/>}
        Revoke
      </button>
    </div>
  );
}
