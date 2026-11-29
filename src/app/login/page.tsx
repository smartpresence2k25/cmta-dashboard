"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { ErrorNote } from "@/components/ui";

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (res.ok) {
        router.push("/");
        router.refresh();
      } else {
        setError("Incorrect dashboard password.");
      }
    } catch {
      setError("Could not reach the server. Is the dashboard running?");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-void p-4">
      <form onSubmit={handleSubmit} className="card flex w-full max-w-xs flex-col gap-4 p-5">
        <div className="flex items-center gap-3">
          <span className="icon-btn bg-surface2" aria-hidden="true">
            <Lock size={16} strokeWidth={1.5} />
          </span>
          <div>
            <h1 className="mono text-xs font-bold tracking-[0.18em] text-fg">CMTA</h1>
            <p className="micro mt-0.5">Private desk — enter password</p>
          </div>
        </div>

        <input
          type="password"
          placeholder="Dashboard password"
          aria-label="Dashboard password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="field w-full"
        />

        {error && <ErrorNote>{error}</ErrorNote>}

        <button type="submit" disabled={loading || !password} className="btn-primary w-full">
          {loading ? "Authenticating…" : "Unlock"}
        </button>
      </form>
    </div>
  );
}
