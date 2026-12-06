"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, LoaderCircle, Mail, ShieldCheck, Zap } from "lucide-react";
import { authClient } from "@/lib/auth/client";

type Mode = "sign-in" | "sign-up";

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<"form" | "verify">("form");
  const [otp, setOtp] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (mode === "sign-up" && step === "verify") {
        const { error: verifyError } = await authClient.emailOtp.verifyEmail({ email, otp });
        if (verifyError) throw verifyError;
        setMessage("Email verified. You can now sign in.");
        router.replace("/auth/sign-in?verified=1");
        router.refresh();
        return;
      }
      if (mode === "sign-up") {
        const { error: signUpError } = await authClient.signUp.email({ email, password, name: name.trim() || email.split("@")[0] });
        if (signUpError) throw signUpError;
        setStep("verify");
        setMessage("We sent a verification code to your email. Enter it below to activate your account.");
      } else {
        const { error: signInError } = await authClient.signIn.email({ email, password });
        if (signInError) throw signInError;
        router.replace("/");
        router.refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    setBusy(true);
    setError("");
    try {
      const { error: resendError } = await authClient.emailOtp.sendVerificationOtp({ email, type: "email-verification" });
      if (resendError) throw resendError;
      setMessage("A new verification code has been sent.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resend the code.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-12">
      <div className="pointer-events-none absolute -left-40 top-1/4 h-96 w-96 rounded-full bg-emerald-400/[0.07] blur-3xl" />
      <div className="pointer-events-none absolute -right-32 bottom-0 h-96 w-96 rounded-full bg-cyan-400/[0.06] blur-3xl" />
      <div className="relative grid w-full max-w-5xl overflow-hidden rounded-[28px] border border-white/[0.09] bg-[#0b171b]/95 shadow-2xl shadow-black/40 md:grid-cols-[1.05fr_.95fr]">
        <section className="hidden flex-col justify-between border-r border-white/[0.07] bg-gradient-to-br from-emerald-300/[0.08] via-transparent to-cyan-300/[0.04] p-10 md:flex">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-300/20 bg-emerald-300/10 text-emerald-200"><Zap size={21}/></div>
            <div><div className="text-lg font-semibold tracking-tight text-white">bizflow<span className="text-emerald-300">.</span></div><div className="text-[9px] tracking-[.2em] text-slate-500">REVENUE OPERATIONS</div></div>
          </div>
          <div className="max-w-sm">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-emerald-300/15 bg-emerald-300/[0.06] px-3 py-1.5 text-[10px] font-medium text-emerald-200"><ShieldCheck size={12}/> BUILT FOR TRUSTED AUTOMATION</div>
            <h1 className="text-4xl font-semibold leading-[1.15] tracking-tight text-white">Turn customer intent into <span className="text-emerald-300">measurable growth.</span></h1>
            <p className="mt-5 text-sm leading-7 text-slate-400">A clearer view of every customer signal, follow-up, and revenue opportunity — with your team always in control.</p>
          </div>
          <div className="text-[10px] text-slate-600">© {new Date().getFullYear()} BizFlow AI</div>
        </section>

        <section className="p-7 sm:p-10">
          <div className="mb-8 flex items-center gap-3 md:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-300/10 text-emerald-200"><Zap size={19}/></div>
            <span className="text-lg font-semibold text-white">bizflow<span className="text-emerald-300">.</span></span>
          </div>
          <div className="eyebrow mb-3">{mode === "sign-in" ? "WELCOME BACK" : "GET STARTED"}</div>
          <h2 className="text-2xl font-semibold tracking-tight text-white">{mode === "sign-in" ? "Sign in to BizFlow" : "Create your workspace account"}</h2>
          <p className="mt-2 text-xs leading-6 text-slate-500">{mode === "sign-in" ? "Pick up where your team left off." : "Start with a secure account. You can invite your team later."}</p>

          <form onSubmit={submit} className="mt-8 space-y-4">
            {mode === "sign-up" && step === "form" && <label className="block"><span className="mb-2 block text-[11px] font-medium text-slate-400">Your name</span><input value={name} onChange={e=>setName(e.target.value)} autoComplete="name" className="w-full rounded-xl border border-white/10 bg-white/[0.035] px-4 py-3 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-emerald-300/50" placeholder="Jordan Davis"/></label>}
            {mode === "sign-up" && step === "verify" ? <label className="block"><span className="mb-2 block text-[11px] font-medium text-slate-400">6-digit verification code</span><input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={e=>setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} className="w-full rounded-xl border border-white/10 bg-white/[0.035] px-4 py-3 text-center text-lg tracking-[.45em] text-white outline-none focus:border-emerald-300/50" placeholder="000000"/></label> : <label className="block"><span className="mb-2 block text-[11px] font-medium text-slate-400">Work email</span><span className="relative block"><Mail size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-600"/><input required type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email" className="w-full rounded-xl border border-white/10 bg-white/[0.035] py-3 pl-11 pr-4 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-emerald-300/50" placeholder="you@company.com"/></span></label>}
            {!(mode === "sign-up" && step === "verify") && <label className="block"><span className="mb-2 block text-[11px] font-medium text-slate-400">Password</span><input required minLength={8} type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete={mode === "sign-in" ? "current-password" : "new-password"} className="w-full rounded-xl border border-white/10 bg-white/[0.035] px-4 py-3 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-emerald-300/50" placeholder="At least 8 characters"/></label>}
            {error && <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/[0.06] px-3 py-2 text-xs text-rose-200">{error}</p>}
            {message && <p role="status" className="rounded-lg border border-emerald-300/20 bg-emerald-300/[0.06] px-3 py-2 text-xs leading-5 text-emerald-200">{message}</p>}
            <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-300 px-4 py-3.5 text-sm font-semibold text-[#071411] transition hover:bg-emerald-200 disabled:cursor-not-allowed disabled:opacity-60">
              {busy ? <LoaderCircle size={16} className="animate-spin"/> : null}
              {busy ? "Please wait..." : mode === "sign-in" ? "Sign in" : step === "verify" ? "Verify email" : "Create account"}
              {!busy && <ArrowRight size={15}/>}
            </button>
          </form>
          {mode === "sign-up" && step === "verify" && <button type="button" onClick={resendCode} disabled={busy} className="mt-4 w-full text-center text-[11px] font-medium text-emerald-300 hover:text-emerald-200 disabled:opacity-50">Resend verification code</button>}

          {mode === "sign-in" && <div className="mt-4 text-right"><Link href="/auth/forgot-password" className="text-[11px] text-slate-500 hover:text-emerald-300">Forgot password?</Link></div>}
          <div className="mt-7 border-t border-white/[0.07] pt-6 text-center text-xs text-slate-500">
            {mode === "sign-in" ? "New to BizFlow? " : "Already have an account? "}
            <Link className="font-semibold text-emerald-300 hover:text-emerald-200" href={mode === "sign-in" ? "/auth/sign-up" : "/auth/sign-in"}>{mode === "sign-in" ? "Create an account" : "Sign in"}</Link>
          </div>
          <p className="mt-6 text-center text-[10px] leading-5 text-slate-600">By continuing, you agree to use BizFlow responsibly and respect customer consent and communication preferences.</p>
        </section>
      </div>
    </main>
  );
}
