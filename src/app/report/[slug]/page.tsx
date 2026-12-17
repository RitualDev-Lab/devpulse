import React from "react";
import type { Metadata } from "next";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { eq } from "drizzle-orm";
import { ReportPortalTabsClient } from "./ReportPortalTabsClient";
import { notFound } from "next/navigation";
import { AlertCircle, ShieldCheck } from "lucide-react";
import { normalizeThemeId, getPresetThemeCss, scopeCustomCss } from "@/lib/layout/css-scoper";
import { DEMO_PROJECT_SLUG, buildFallbackDemoProject } from "@/lib/security/demo-project";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ tab?: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const [project] = await db
    .select({ name: projects.name, description: projects.description })
    .from(projects)
    .where(eq(projects.slug, slug))
    .limit(1)
    .catch(() => []);

  const title = project
    ? `Report a Bug or Feature — ${project.name}`
    : "Public Bug & Feature Portal";
  const description =
    project?.description ||
    "Submit crash logs, reproduction steps, and feature feedback directly to maintainers with no GitHub login required.";

  return {
    title,
    description,
    alternates: { canonical: `/report/${encodeURIComponent(slug)}` },
    openGraph: {
      title,
      description,
      images: ["/api/og?mode=home"],
    },
  };
}

export default async function BugReportPage({ params, searchParams }: PageProps) {
  const { slug } = await params;
  const sp = (await searchParams) || {};
  const initialTab = sp.tab === "feedback" ? "feedback" : "bug";

  // Find project by slug (never expose private telemetryApiKey in public HTML)
  const [dbProject] = await db
    .select({
      id: projects.id,
      name: projects.name,
      slug: projects.slug,
      description: projects.description,
      theme: projects.theme,
      customCss: projects.customCss,
    })
    .from(projects)
    .where(eq(projects.slug, slug))
    .limit(1)
    .catch(() => []);

  const isDemoPortal = slug === DEMO_PROJECT_SLUG;
  const fallbackDemo = isDemoPortal ? buildFallbackDemoProject() : null;
  const project =
    dbProject ||
    (fallbackDemo
      ? {
          id: fallbackDemo.id,
          name: fallbackDemo.name,
          slug: fallbackDemo.slug,
          description:
            "Submit crash logs, reproduction steps, and feature requests directly to the DevPulse HQ team.",
          theme: fallbackDemo.theme,
          customCss: fallbackDemo.customCss,
        }
      : null);

  if (!project) {
    notFound();
  }

  const activeTheme = normalizeThemeId(project.theme);
  const dynamicCss = [
    getPresetThemeCss(activeTheme),
    scopeCustomCss(project.customCss || "", ".devpulse-workspace"),
  ]
    .filter(Boolean)
    .join("\n");

  const turnstileSiteKey =
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || "0x4AAAAAAGRcrYre1ndzSEjF";

  return (
    <div
      data-theme={activeTheme}
      className="devpulse-shell min-h-screen bg-zinc-950 text-zinc-100 flex flex-col justify-between py-12 px-4 sm:px-6"
    >
      {dynamicCss && <style dangerouslySetInnerHTML={{ __html: dynamicCss }} />}
      <div className="devpulse-workspace max-w-xl mx-auto w-full">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-red-600 via-amber-500 to-amber-400 p-[1px] mx-auto mb-3 shadow-lg shadow-red-500/10">
            <div className="w-full h-full bg-zinc-950 rounded-[15px] flex items-center justify-center">
              <AlertCircle className="w-6 h-6 text-amber-400" />
            </div>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white mb-1">
            Report an Issue with {project.name}
          </h1>
          <p className="text-sm text-zinc-400">
            Submit a bug, crash report, or feedback directly to the maintainers at{" "}
            <span className="text-zinc-200 font-medium">ritualdev-lab</span>. No GitHub account required.
          </p>
        </div>

        {/* Client submission & feature voting portal */}
        <div className="bg-zinc-900/90 border border-zinc-800 rounded-3xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl">
          <ReportPortalTabsClient
            projectSlug={project.slug}
            projectName={project.name}
            turnstileSiteKey={turnstileSiteKey}
            initialTab={initialTab}
            portalTheme={activeTheme}
            isDemo={isDemoPortal}
          />
        </div>

        {/* Security / Privacy notice */}
        <div className="mt-6 flex items-center justify-center gap-2 text-xs text-zinc-500">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          <span>Protected by Cloudflare Turnstile &bull; Delivered securely to DevPulse HQ</span>
        </div>
      </div>

      <footer className="mt-12 text-center text-xs text-zinc-600">
        Powered by DevPulse &bull; Open-Source Maintainer Hub by ritualdev-lab
      </footer>
    </div>
  );
}
