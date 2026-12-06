"use client";

import { FormEvent, useState } from "react";
import { Check, Copy, LoaderCircle, LockKeyhole, Plus, Webhook } from "lucide-react";

type CreatedConnection = {
  id: string;
  name: string;
  webhookUrl: string;
  secret: string;
};

export function WebhookConnector() {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<CreatedConnection | null>(null);
  const [copied, setCopied] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/integrations/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not create webhook.");
      setCreated(result);
      setName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create webhook.");
    } finally {
      setBusy(false);
    }
  }

  async function copy(label: string, value: string) {
    await navigator.clipboard.writeText(value);
    setCopied(label);
    window.setTimeout(() => setCopied(""), 1800);
  }

  return (
    <section className="surface rounded-2xl p-5 sm:p-6">
      <div className="mb-5 flex items-start gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-300/15 bg-emerald-300/[0.07] text-emerald-200"><Webhook size={18}/></div>
        <div className="min-w-0 flex-1"><h2 className="text-sm font-semibold text-slate-100">Signed commerce webhook</h2><p className="mt-1 text-[11px] leading-5 text-slate-500">Connect Shopify or WooCommerce without sharing store admin credentials. BizFlow verifies each HMAC signature before accepting an event.</p></div>
      </div>

      {!created ? <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row">
        <input required minLength={2} maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="Store name (e.g. Northstar Store)" className="min-w-0 flex-1 rounded-xl border border-white/10 bg-white/[0.035] px-4 py-3 text-xs text-white outline-none placeholder:text-slate-600 focus:border-emerald-300/50"/>
        <button disabled={busy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-300 px-4 py-3 text-xs font-semibold text-[#071411] hover:bg-emerald-200 disabled:opacity-60">{busy ? <LoaderCircle size={14} className="animate-spin"/> : <Plus size={14}/>}Create endpoint</button>
      </form> : <div className="space-y-4">
        <div className="rounded-xl border border-emerald-300/20 bg-emerald-300/[0.05] p-4">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-emerald-200"><Check size={14}/> Endpoint created for {created.name}</div>
          <p className="text-[10px] leading-5 text-slate-400">Copy the signing secret now. It is encrypted at rest and shown only once in this setup flow.</p>
        </div>
        <div><div className="mb-2 text-[10px] font-medium uppercase tracking-wider text-slate-500">Webhook URL</div><div className="flex gap-2"><code className="min-w-0 flex-1 break-all rounded-lg border border-white/[0.08] bg-black/20 px-3 py-3 text-[10px] text-slate-300">{created.webhookUrl}</code><button type="button" onClick={()=>copy("url",created.webhookUrl)} className="rounded-lg border border-white/10 px-3 text-slate-400 hover:text-white" aria-label="Copy webhook URL">{copied === "url" ? <Check size={14}/> : <Copy size={14}/>}</button></div></div>
        <div><div className="mb-2 text-[10px] font-medium uppercase tracking-wider text-slate-500">Signing secret</div><div className="flex gap-2"><code className="min-w-0 flex-1 break-all rounded-lg border border-white/[0.08] bg-black/20 px-3 py-3 text-[10px] text-emerald-200">{created.secret}</code><button type="button" onClick={()=>copy("secret",created.secret)} className="rounded-lg border border-white/10 px-3 text-slate-400 hover:text-white" aria-label="Copy signing secret">{copied === "secret" ? <Check size={14}/> : <Copy size={14}/>}</button></div></div>
        <div className="flex items-start gap-2 text-[10px] leading-5 text-amber-200/80"><LockKeyhole size={13} className="mt-0.5 shrink-0"/> Store this secret in your commerce platform's webhook configuration. Never paste it into a public issue or support chat.</div>
        <button type="button" onClick={()=>setCreated(null)} className="text-[11px] font-medium text-emerald-300 hover:text-emerald-200">Create another endpoint</button>
      </div>}

      {error && <p role="alert" className="mt-3 rounded-lg border border-rose-400/20 bg-rose-400/[0.06] px-3 py-2 text-[11px] text-rose-200">{error}</p>}
    </section>
  );
}
