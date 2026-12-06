"use client";

import React, { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { SearchConsoleInsights } from "./SearchConsoleInsights";

type Status = {
  connected: boolean;
  googleEmail: string | null;
  siteUrl: string | null;
  lastSyncedAt: string | null;
  sites?: string[];
  sitesError?: boolean;
};

// Same value as GSC_SCOPE in src/lib/seo/gsc/google.ts. Kept local so the client bundle skips server helpers.
const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

const RESULT_MESSAGES: Record<string, string> = {
  connected: "Google Search Console is connected. Choose a property to import data.",
  "missing-scope":
    "Google did not grant Search Console read access. Connect again and keep the Search Console permission ticked.",
  error: "Could not connect Google Search Console. Try again.",
};

export function SearchConsoleCard({ projectId, isDemo = false }: { projectId: string; isDemo?: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [site, setSite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (isDemo) return;
    let active = true;
    (async () => {
      const res = await fetch(`/api/v1/projects/search-console?projectId=${encodeURIComponent(projectId)}`);
      const data = (await res.json().catch(() => ({}))) as Status & { error?: string };
      if (!active) return;
      if (!res.ok) {
        setError(data.error || "Could not load Search Console status");
        return;
      }
      const gsc = new URLSearchParams(window.location.search).get("gsc");
      setResult(gsc ? (RESULT_MESSAGES[gsc] ?? null) : null);
      setStatus(data);
      setSite(data.sites?.[0] ?? "");
    })().catch(() => {
      if (active) setError("Could not load Search Console status");
    });
    return () => {
      active = false;
    };
  }, [projectId, isDemo, reload]);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/projects/search-console/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not start Google sign-in");
      const supabase = createClient();
      const { error: linkError } = await supabase.auth.linkIdentity({
        provider: "google",
        options: {
          scopes: `openid email profile ${GSC_SCOPE}`,
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(window.location.pathname)}`,
          queryParams: { access_type: "offline", prompt: "consent" },
        },
      });
      if (linkError) throw new Error(linkError.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start Google sign-in");
      setBusy(false);
    }
  }

  async function saveSite() {
    if (!site || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/projects/search-console", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, siteUrl: site }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not save the property");
      setReload((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the property");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/projects/search-console?projectId=${encodeURIComponent(projectId)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Could not disconnect Search Console");
      setResult(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect Search Console");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-zinc-100">Google Search Console</h3>
        <p className="text-xs text-zinc-500">
          Read-only access to clicks, impressions, and rankings for a verified property.
        </p>
      </div>

      {isDemo ? (
        <p className="text-xs text-zinc-500">Demo data: sign in and connect a project to link Search Console.</p>
      ) : !status ? (
        <p className="text-xs text-zinc-500">{error ?? "Loading..."}</p>
      ) : !status.connected ? (
        <div className="space-y-3">
          <p className="text-xs text-zinc-400">Not connected.</p>
          <button
            type="button"
            onClick={connect}
            disabled={busy}
            className="px-4 py-2 rounded-md bg-zinc-100 text-zinc-900 text-sm font-medium disabled:opacity-50"
          >
            {busy ? "Redirecting..." : "Connect Google Search Console"}
          </button>
        </div>
      ) : !status.siteUrl ? (
        <div className="space-y-3">
          <p className="text-xs text-zinc-400">
            Connected as {status.googleEmail ?? "a Google account"}. Choose a verified property.
          </p>
          {status.sitesError ? (
            <p className="text-xs text-amber-400">
              Could not load properties. Reconnect Google Search Console and try again.
            </p>
          ) : status.sites && status.sites.length === 0 ? (
            <p className="text-xs text-zinc-500">
              This Google account has no verified Search Console properties.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={site}
                onChange={(e) => setSite(e.target.value)}
                className="bg-zinc-950 border border-zinc-700 rounded-md px-2 py-2 text-sm text-zinc-100"
                aria-label="Search Console property"
              >
                {(status.sites ?? []).map((url) => (
                  <option key={url} value={url}>
                    {url}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={saveSite}
                disabled={busy || !site}
                className="px-4 py-2 rounded-md bg-zinc-100 text-zinc-900 text-sm font-medium disabled:opacity-50"
              >
                Save property
              </button>
            </div>
          )}
          <button type="button" onClick={disconnect} disabled={busy} className="text-xs text-zinc-400 underline">
            Disconnect
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-zinc-400">
            Property <span className="text-zinc-200">{status.siteUrl}</span> from{" "}
            {status.googleEmail ?? "a Google account"}.
          </p>
          <button type="button" onClick={disconnect} disabled={busy} className="text-xs text-zinc-400 underline">
            Disconnect
          </button>
        </div>
      )}

      {result ? <p className="text-xs text-zinc-400">{result}</p> : null}
      {error && status ? <p className="text-xs text-red-400">{error}</p> : null}
      {status?.connected && status.siteUrl ? <SearchConsoleInsights projectId={projectId} enabled={!isDemo} /> : null}
    </section>
  );
}
