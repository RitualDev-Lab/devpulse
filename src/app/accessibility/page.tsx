import type { Metadata } from "next";
import Link from "next/link";
import { Accessibility, ArrowLeft, CheckCircle2, Keyboard, ShieldCheck } from "lucide-react";

export const metadata: Metadata = {
  title: "Accessibility Statement & WCAG 2.2 AA VPAT | DevPulse",
  description:
    "DevPulse WCAG 2.2 Level AA conformance statement, keyboard grid controls (SC 2.5.7), contrast tokens, virtualized streams, and accessibility support contact.",
  alternates: { canonical: "/accessibility" },
};

export default function AccessibilityPage() {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 py-12 px-4 sm:px-6">
      <div className="max-w-4xl mx-auto space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to DevPulse</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>WCAG 2.2 Level AA Audited in CI</span>
          </span>
        </div>

        <header className="space-y-3 border-b border-zinc-800 pb-6">
          <div className="flex items-center gap-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider">
            <Accessibility className="w-4 h-4" aria-hidden="true" />
            <span>Accessibility &amp; VPAT Disclosure</span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-white">
            DevPulse Accessibility Statement
          </h1>
          <p className="text-sm text-zinc-400 leading-relaxed max-w-3xl">
            DevPulse is committed to meeting <strong>Web Content Accessibility Guidelines (WCAG) 2.2 Level AA</strong>{" "}
            across the Mission Control dashboard, analytics visualizations, keyboard-driven modals, and public status and
            bug-report portals.
          </p>
        </header>

        <main id="main-content" className="space-y-6">
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Keyboard className="w-4 h-4 text-indigo-400" aria-hidden="true" />
                <h2>Keyboard &amp; Single-Pointer Navigation</h2>
              </div>
              <ul className="text-xs text-zinc-300 space-y-2 list-disc pl-4 leading-relaxed">
                <li>
                  Explicit <strong>Skip to main content</strong> landmark link jumping directly to{" "}
                  <code>#main-content</code>.
                </li>
                <li>
                  Global Command Palette via <code>Cmd+K</code> / <code>Ctrl+K</code> with focus restoration on close.
                </li>
                <li>
                  WCAG 2.2 SC 2.5.7 Dragging Movements alternatives: every dashboard widget provides single-click{" "}
                  <strong>Move earlier / Move later</strong> and width preset buttons plus <code>aria-live=&quot;polite&quot;</code>{" "}
                  coordinate announcements.
                </li>
                <li>
                  Crash issue viewer shortcuts (<code>j</code> / <code>k</code> issue navigation, <code>Escape</code> close,
                  tab-trapped dialogs).
                </li>
              </ul>
            </div>

            <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                <h2>Contrast, Charts &amp; Mobile Ergonomics</h2>
              </div>
              <ul className="text-xs text-zinc-300 space-y-2 list-disc pl-4 leading-relaxed">
                <li>
                  High-contrast themes maintain &gt;= 4.5:1 text contrast and &gt;= 3:1 non-text graphical contrast across
                  all series tokens.
                </li>
                <li>
                  Charts include keyboard-accessible <strong>Show Chart / Show Table</strong> toggles plus non-color status
                  badges and <code>tabular-nums</code> KPI alignment.
                </li>
                <li>
                  Zero-CLS SSR layout persistence via HTTP cookie <code>dp_grid_v1</code> and automatic single-column
                  stacking under <code>768px</code>.
                </li>
                <li>
                  Automated CI verification using Playwright + <code>@axe-core/playwright</code> across desktop (1280x800)
                  and mobile (390x844) viewports.
                </li>
              </ul>
            </div>
          </section>

          <section className="p-6 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-3 text-xs text-zinc-300">
            <h2 className="text-sm font-bold text-white">Feedback &amp; Accessibility Support</h2>
            <p className="leading-relaxed">
              Encountered a keyboard barrier, contrast flaw, or screen-reader issue? Email{" "}
              <a href="mailto:accessibility@ritualdev.in" className="text-indigo-400 hover:underline font-medium">
                accessibility@ritualdev.in
              </a>{" "}
              or submit diagnostics through{" "}
              <Link href="/report/ritual-core" className="text-indigo-400 hover:underline font-medium">
                the public Bug Portal
              </Link>
              . We acknowledge accessibility reports within 1 business day.
            </p>
          </section>
        </main>

        <footer className="border-t border-zinc-800 pt-6 flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-400">
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/dashboard?demo=1" className="hover:text-white transition">Live Demo</Link>
            <Link href="/trust" className="hover:text-white transition">Trust &amp; DPA</Link>
            <Link href="/privacy" className="hover:text-white transition">Privacy</Link>
          </div>
          <span>WCAG 2.2 Level AA • RitualDev Lab</span>
        </footer>
      </div>
    </div>
  );
}
