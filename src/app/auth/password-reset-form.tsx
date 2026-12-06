"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, LoaderCircle, LockKeyhole, Mail, Zap } from "lucide-react";
import { authClient } from "@/lib/auth/client";

export function PasswordResetForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"request" | "reset">("request");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (step === "request") {
        const { error: requestError } = await authClient.forgetPassword.emailOtp({ email });
        if (requestError) throw requestError;
        setStep("reset");
        setMessage("If an account exists for this address, a password reset code has been sent.");
      } else {
        const { error: resetError } = await authClient.emailOtp.resetPassword({ email, otp, password });
        if (resetError) throw resetError;
        router.replace("/auth/sign-in?password-reset=1");
        router.refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-12">
      <section className="surface relative w-full max-w-md rounded-[28px] p-7 sm:p-10">
        <div className="mb-8 flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-300/20 bg-emerald-300/10 text-emerald-200"><Zap size={20}/></div><div className="text-lg font-semibold text-white">bizflow<span className="text-emerald-300">.</span></div></div>
        <div className="eyebrow mb-3">ACCOUNT RECOVERY</div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">{step === "request" ? "Reset your password" : "Choose a new password"}</h1>
        <p className="mt-2 text-xs leading-6 text-slate-500">{step === "request" ? "We’ll send a one-time code to your account email." : "Enter the code from your email and a new password."}</p>
        <form onSubmit={submit} className="mt-8 space-y-4">
          <label className="block"><span className="mb-2 block text-[11px] font-medium text-slate-400">Email address</span><span className="relative block"><Mail size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-600"/><input required type="email" value={email} onChange={e=>setEmail(e.target.value)} className="w-full rounded-xl border border-white/10 bg-white/[0.035] py-3 pl-11 pr-4 text-sm text-white outline-none focus:border-emerald-300/50" placeholder="you@company.com" disabled={step === "reset"}/></span></label>
          {step === "reset" && <>
            <label className="block"><span className="mb-2 block text-[11px] font-medium text-slate-400">6-digit reset code</span><input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={e=>setOtp(e.target.value.replace(/\D/g,"").slice(0,6))} className="w-full rounded-xl border border-white/10 bg-white/[0.035] px-4 py-3 text-center text-lg tracking-[.45em] text-white outline-none focus:border-emerald-300/50" placeholder="000000"/></label>
            <label className="block"><span className="mb-2 block text-[11px] font-medium text-slate-400">New password</span><span className="relative block"><LockKeyhole size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-600"/><input required minLength={8} type="password" value={password} onChange={e=>setPassword(e.target.value)} className="w-full rounded-xl border border-white/10 bg-white/[0.035] py-3 pl-11 pr-4 text-sm text-white outline-none focus:border-emerald-300/50" placeholder="At least 8 characters"/></span></label>
          </>}
          {error && <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/[0.06] px-3 py-2 text-xs text-rose-200">{error}</p>}
          {message && <p role="status" className="rounded-lg border border-emerald-300/20 bg-emerald-300/[0.06] px-3 py-2 text-xs leading-5 text-emerald-200">{message}</p>}
          <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-300 px-4 py-3.5 text-sm font-semibold text-[#071411] hover:bg-emerald-200 disabled:opacity-60">{busy ? <LoaderCircle size={16} className="animate-spin"/> : null}{busy ? "Please wait..." : step === "request" ? "Send reset code" : "Update password"}{!busy && <ArrowRight size={15}/>}</button>
        </form>
        <div className="mt-7 border-t border-white/[0.07] pt-6 text-center text-xs text-slate-500"><Link href="/auth/sign-in" className="font-semibold text-emerald-300 hover:text-emerald-200">Back to sign in</Link></div>
      </section>
    </main>
  );
}
