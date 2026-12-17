"use client";

import React, { useState, useEffect, useRef } from "react";
import { Send, CheckCircle2, AlertOctagon, Terminal, Paperclip, X, Loader2, ShieldCheck } from "lucide-react";

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: Record<string, unknown>) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

interface BugReportClientFormProps {
  projectSlug: string;
  projectName: string;
  turnstileSiteKey: string;
  portalTheme?: string;
  isDemo?: boolean;
}

export function BugReportClientForm({
  projectSlug,
  projectName,
  turnstileSiteKey,
  portalTheme,
  isDemo = false,
}: BugReportClientFormProps) {
  const [errorName, setErrorName] = useState("");
  const [message, setMessage] = useState("");
  const [stackTrace, setStackTrace] = useState("");
  const [runtime, setRuntime] = useState("node");
  const [reporterEmail, setReporterEmail] = useState("");
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [hasImagePreview, setHasImagePreview] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const isRasterImage =
      Boolean(attachmentFile) &&
      /^image\/(?:png|jpeg|webp|gif)$/i.test(attachmentFile?.type || "");
    if (!attachmentFile || !isRasterImage || typeof createImageBitmap !== "function") {
      setHasImagePreview(false);
      return;
    }
    let cancelled = false;
    setHasImagePreview(true);
    void createImageBitmap(attachmentFile)
      .then((bmp) => {
        if (cancelled) {
          bmp.close();
          return;
        }
        const canvas = previewCanvasRef.current;
        if (canvas) {
          canvas.width = bmp.width;
          canvas.height = bmp.height;
          canvas.getContext("2d")?.drawImage(bmp, 0, 0);
        }
        bmp.close();
      })
      .catch(() => {
        if (!cancelled) setHasImagePreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attachmentFile]);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string>("");
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (submitted || !turnstileSiteKey) return;

    const renderWidget = () => {
      if (!window.turnstile || !turnstileContainerRef.current) return;
      if (widgetIdRef.current) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
      }
      const themeAttr = portalTheme || document.documentElement.getAttribute("data-theme");
      widgetIdRef.current = window.turnstile.render(turnstileContainerRef.current, {
        sitekey: turnstileSiteKey,
        theme: themeAttr === "minimal_white" ? "light" : "dark",
        callback: (token: string) => setTurnstileToken(token),
        "expired-callback": () => setTurnstileToken(""),
        "error-callback": () => setTurnstileToken(""),
      });
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]'
      );
      if (existingScript) {
        existingScript.addEventListener("load", renderWidget);
      } else {
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.onload = renderWidget;
        document.head.appendChild(script);
      }
    }

    return () => {
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }
    };
  }, [submitted, turnstileSiteKey]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!turnstileToken) {
      setErrorMessage("Please complete the Cloudflare Turnstile verification check first.");
      return;
    }

    setSubmitting(true);
    setErrorMessage("");

    try {
      let attachmentKey: string | null = null;

      // Direct Cloudflare R2 presigned upload for bug report screenshot or heavy log file
      if (attachmentFile) {
        setUploadingAttachment(true);
        const presignRes = await fetch("/api/v1/storage/presign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectSlug,
            turnstileToken,
            filename: attachmentFile.name,
            contentType: attachmentFile.type || "application/octet-stream",
            sizeBytes: attachmentFile.size,
          }),
        });

        const presignData = await presignRes.json();
        if (!presignRes.ok) {
          throw new Error(presignData.error || "Attachment upload rejected by storage quota guard.");
        }

        const uploadRes = await fetch(presignData.uploadUrl, {
          method: "PUT",
          body: attachmentFile,
        });

        if (!uploadRes.ok) {
          await fetch(
            `/api/v1/storage/presign?objectKey=${encodeURIComponent(presignData.objectKey)}`,
            { method: "DELETE" }
          ).catch(() => {});
          throw new Error("Failed to upload attachment to Cloudflare R2.");
        }

        attachmentKey = presignData.objectKey;
        setUploadingAttachment(false);
      }

      const res = await fetch("/api/v1/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectSlug,
          turnstileToken,
          errorName: errorName || "UserReportedBug",
          message,
          stackTrace: stackTrace || null,
          runtime,
          reporterEmail: reporterEmail || null,
          attachmentKey,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.reset(widgetIdRef.current);
          setTurnstileToken("");
        }
        throw new Error(data.error || "Failed to deliver report. Please try again.");
      }

      setSubmitted(true);
    } catch (err: any) {
      setErrorMessage(err.message || "An unexpected error occurred.");
    } finally {
      setUploadingAttachment(false);
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="text-center py-8 space-y-3">
        <div className="w-12 h-12 rounded-full bg-emerald-950 border border-emerald-800 text-emerald-400 flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-6 h-6" />
        </div>
        <h3 className="text-lg font-bold text-white">Report Delivered Successfully</h3>
        <p className="text-sm text-zinc-400 max-w-sm mx-auto">
          Thank you! Your bug report and diagnostics have been sent directly to the {projectName} team on DevPulse.
        </p>
        <button
          onClick={() => {
            setSubmitted(false);
            setMessage("");
            setStackTrace("");
            setErrorName("");
            setAttachmentFile(null);
          }}
          className="mt-4 px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium transition"
        >
          Submit Another Report
        </button>
      </div>
    );
  }

  const loadSampleBugReport = () => {
    setErrorName("UpstreamTimeoutError");
    setMessage("Stripe webhook signature check exceeded 2800ms on edge POP FRA when promo code OSS2026 was applied.");
    setStackTrace(
      [
        "UpstreamTimeoutError: Stripe webhook signature check exceeded 2800ms at edge POP",
        "    at processPaymentQuote (src/app/api/billing/quote/route.ts:48:15)",
        "    at checkoutHandler (src/components/checkout/CheckoutForm.tsx:112:9)",
      ].join("\n")
    );
    setRuntime("node");
    setReporterEmail("dev@ritualdev.in");
  };

  return (
    <form
      onSubmit={handleSubmit}
      onPaste={(e) => {
        const items = e.clipboardData?.items;
        if (!items) return;
        for (const item of Array.from(items)) {
          if (item.type.startsWith("image/")) {
            const file = item.getAsFile();
            if (file) {
              const ext = file.type.split("/")[1] || "png";
              setAttachmentFile(
                new File([file], `pasted-screenshot.${ext}`, { type: file.type })
              );
              break;
            }
          }
        }
      }}
      className="space-y-4"
    >
      {isDemo && (
        <div className="p-3.5 rounded-2xl bg-zinc-950/90 border border-zinc-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Recent Publicly Triaged Reports (Demo)
            </span>
            <button
              type="button"
              onClick={loadSampleBugReport}
              className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-[11px] font-semibold text-cyan-200 transition"
            >
              Load Sample Bug Report
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
            <div className="p-2.5 rounded-xl bg-zinc-900/90 border border-zinc-800/80">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-rose-300">UpstreamTimeoutError</span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono">AI Grouped</span>
              </div>
              <p className="text-zinc-400 mt-1 line-clamp-2">
                Stripe tax lookup stall on cold FRA isolate &bull; Fix PR #181 linked
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-zinc-900/90 border border-zinc-800/80">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-amber-300">PyPiRateLimitWarning</span>
                <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 font-mono">Resolved</span>
              </div>
              <p className="text-zinc-400 mt-1 line-clamp-2">
                Bounded Retry-After mirror backoff added in v1.4.2
              </p>
            </div>
          </div>
        </div>
      )}
      {errorMessage && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-800 text-red-300 text-xs flex items-center gap-2">
          <AlertOctagon className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div>
        <label className="block text-xs font-semibold text-zinc-300 mb-1">
          Issue Title / Error Headline *
        </label>
        <input
          type="text"
          required
          value={errorName}
          onChange={(e) => setErrorName(e.target.value)}
          placeholder="e.g. CLI crashes with TypeError when token is undefined"
          className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500 transition"
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold text-zinc-300 mb-1">
            Environment / Runtime
          </label>
          <select
            value={runtime}
            onChange={(e) => setRuntime(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-indigo-500 transition"
          >
            <option value="node">Node.js (npm)</option>
            <option value="python">Python (PyPI)</option>
            <option value="rust">Rust (crates.io)</option>
            <option value="cli">CLI Tool</option>
            <option value="browser">Web Browser</option>
            <option value="vscode">VS Code Extension</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-zinc-300 mb-1">
            Your Email (Optional)
          </label>
          <input
            type="email"
            value={reporterEmail}
            onChange={(e) => setReporterEmail(e.target.value)}
            placeholder="For resolution updates"
            className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500 transition"
          />
        </div>
      </div>

      <div>
        <label className="block text-xs font-semibold text-zinc-300 mb-1">
          Detailed Description / Steps to Reproduce *
        </label>
        <textarea
          required
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="What command or function did you run? What happened vs what did you expect?"
          className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500 transition resize-none"
        />
      </div>

      <div>
        <label className="block text-xs font-semibold text-zinc-300 mb-1 flex items-center gap-1.5">
          <Terminal className="w-3.5 h-3.5 text-zinc-400" />
          <span>Error Log / Stack Trace (Optional — heavy 100 KB+ logs offload to R2)</span>
        </label>
        <textarea
          rows={4}
          value={stackTrace}
          onChange={(e) => setStackTrace(e.target.value)}
          placeholder="Paste terminal error logs or stack trace here..."
          className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-xs text-zinc-300 placeholder-zinc-600 focus:outline-none focus:border-indigo-500 transition resize-none"
        />
      </div>

      {/* Screenshot / Log Attachment via Cloudflare R2 Presigned URL */}
      <div>
        <label className="block text-xs font-semibold text-zinc-300 mb-1 flex items-center gap-1.5">
          <Paperclip className="w-3.5 h-3.5 text-cyan-400" />
          <span>Screenshot or Log Attachment (Optional &bull; Direct Cloudflare R2 Upload)</span>
        </label>
        {attachmentFile ? (
          <div className="space-y-2 p-2.5 rounded-xl bg-zinc-950 border border-cyan-500/40 text-xs text-zinc-200">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-mono">
                {attachmentFile.name} ({Math.max(1, Math.round(attachmentFile.size / 1024))} KB)
              </span>
              <button
                type="button"
                onClick={() => setAttachmentFile(null)}
                className="text-zinc-400 hover:text-white p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {hasImagePreview && (
              <canvas
                ref={previewCanvasRef}
                aria-label="Attached screenshot preview"
                className="max-h-40 max-w-full rounded-lg border border-zinc-800 object-contain"
              />
            )}
          </div>
        ) : (
          <div className="p-2.5 rounded-xl bg-zinc-950/70 border border-dashed border-zinc-800 space-y-1.5">
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,.txt,.log,.json"
              onChange={(e) => {
                const f = e.target.files?.[0] || null;
                setAttachmentFile(f);
              }}
              className="w-full text-xs text-zinc-400 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-zinc-800 file:text-zinc-200 hover:file:bg-zinc-700 cursor-pointer"
            />
            <p className="text-[11px] text-zinc-500">
              Tip: Press <kbd className="px-1 py-0.5 rounded bg-zinc-800 text-zinc-300 font-mono">Ctrl+V</kbd> anywhere in this form to attach a screenshot from clipboard.
            </p>
          </div>
        )}
      </div>

      {/* Cloudflare Turnstile Bot Verification */}
      <div className="p-3 rounded-2xl bg-zinc-950 border border-zinc-800 space-y-2">
        <div className="flex items-center justify-between text-[11px] text-zinc-400">
          <span className="flex items-center gap-1.5 font-medium text-zinc-300">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            Human Verification (Cloudflare Turnstile)
          </span>
          {turnstileToken && (
            <span className="text-emerald-400 font-semibold">Verified</span>
          )}
        </div>
        <div ref={turnstileContainerRef} className="min-h-[65px] flex items-center" />
      </div>

      <button
        type="submit"
        disabled={submitting || !turnstileToken}
        className="w-full py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/20 transition disabled:opacity-50"
      >
        {uploadingAttachment ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Uploading Attachment to R2...</span>
          </>
        ) : (
          <>
            <Send className="w-4 h-4" />
            <span>{submitting ? "Delivering Report..." : "Submit Bug Report"}</span>
          </>
        )}
      </button>
    </form>
  );
}
