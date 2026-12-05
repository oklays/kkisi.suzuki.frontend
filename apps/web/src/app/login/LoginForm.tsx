"use client";

import { useState } from "react";
import { useHydrated } from "@/components/use-hydrated";
import { ArrowRight, LockKeyhole, UserRound } from "lucide-react";
import { safeNextPath } from "@koperasi/domain/auth/redirect";

const MESSAGES: Record<number, string> = {
  401: "Username atau password salah.",
  429: "Terlalu banyak percobaan. Coba lagi beberapa menit lagi.",
  403: "Permintaan ditolak. Buka aplikasi dari alamat yang benar.",
  503: "Layanan masuk sedang tidak tersedia. Coba lagi nanti.",
};

export function LoginForm({ fallback = "/pos", notice = "" }: { fallback?: "/pos" | "/console?entry=login"; notice?: string }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const hydrated = useHydrated();   // no native (GET) submission of the credentials before React owns the form

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ username: String(form.get("username") ?? ""), password: String(form.get("password") ?? "") }),
      });
      if (response.ok) { window.location.assign(safeNextPath(new URLSearchParams(window.location.search).get("next"), fallback)); return; }
      setError(MESSAGES[response.status] ?? "Tidak dapat masuk. Coba lagi.");
    } catch { setError(MESSAGES[503]); }
    setBusy(false);
  }

  // method/action make the server-rendered fallback safe on its own: even if the disabled state were bypassed before hydration (or with JavaScript
  // off), a native submission is a POST to the JSON-only login API (refused; nothing in any URL), never a GET carrying the credentials.
  return (
    <form className="login-card" method="post" action="/api/auth/login" onSubmit={(event) => void submit(event)}>
      <header className="login-heading">
        <h1>Masuk ke Akun Anda</h1>
        <p>Silakan masuk dengan akun Anda untuk mengakses sistem Koperasi Suzuki.</p>
      </header>
      <label className="login-field">Username
        <span className="login-input-wrap"><UserRound size={19} aria-hidden="true" /><input name="username" autoComplete="username" placeholder="Masukkan username Anda" required maxLength={100} /></span>
      </label>
      <label className="login-field">Password
        <span className="login-input-wrap"><LockKeyhole size={19} aria-hidden="true" /><input name="password" type="password" autoComplete="current-password" placeholder="Masukkan password Anda" required maxLength={128} /></span>
      </label>
      {notice && !error && <p className="login-notice" role="status">{notice}</p>}
      {error && <p className="login-error" role="alert">{error}</p>}
      <button type="submit" disabled={busy || !hydrated}>{busy ? "Memeriksa…" : "Masuk"}<ArrowRight size={19} aria-hidden="true" /></button>
    </form>
  );
}
