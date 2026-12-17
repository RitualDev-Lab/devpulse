import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, FileCode2, GitBranch, ShieldCheck } from "lucide-react";
import { DevpulseManifestGenerator } from "@/components/dashboard/DevpulseManifestGenerator";

export const metadata: Metadata = {
  title: "devpulse.yaml Service Manifest Guide | DevPulse Docs",
  description:
    "Create a devpulse.yaml in your repository so DevPulse can grade its production-readiness scorecard: fields, tiers, gates, and how the scorecard reads the file.",
  alternates: {
    canonical: "/docs/devpulse-yaml",
  },
};

const FIELDS = [
  { name: "service", type: "string", detail: "Service identifier shown on the scorecard. Lowercase letters, digits, '.', '_', '-'." },
  { name: "tier", type: "tier-1 | tier-2 | tier-3", detail: "Criticality label shown on the scorecard. It does not change which gates apply." },
  { name: "owner", type: "string", detail: "Email or team handle accountable for the service." },
  { name: "ecosystems", type: "list", detail: "Package ecosystems the service ships: npm, pypi, cargo, go, docker, github-actions." },
  { name: "gates", type: "map", detail: "Thresholds the scorecard compares against. Defaults apply to any key you omit." },
];

const GATES = [
  { name: "maxCriticalCves", status: "Graded", detail: "Critical CVEs in the SBOM, checked against OSV. Missing data fails the gate." },
  { name: "minCrashFreeRate", status: "Graded", detail: "Crash-free sessions in the latest release. No release data fails the gate." },
  { name: "minOpenSsfScore", status: "Unavailable", detail: "Declared but not graded yet. Reported as unavailable, never as passed." },
  { name: "requireSlsaProvenance", status: "Unavailable", detail: "Declared but not graded yet. Reported as unavailable, never as passed." },
];

export default function DevpulseYamlGuidePage() {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 px-4 sm:px-6 py-10">
      <div className="max-w-4xl mx-auto space-y-8">
        <Link href="/docs" className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to docs</span>
        </Link>

        <header className="space-y-3 border-b border-zinc-800 pb-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-300 text-xs font-semibold">
            <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>IDP Scorecard</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            devpulse.yaml service manifest
          </h1>
          <p className="text-sm text-zinc-300 max-w-3xl leading-relaxed">
            Add a <code className="text-cyan-300">devpulse.yaml</code> to the root of a connected repository. DevPulse
            reads it from GitHub and grades the service against the thresholds it declares.
          </p>
        </header>

        <main id="main-content" className="space-y-6">
          <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-6 space-y-4">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <GitBranch className="w-4 h-4 text-indigo-300" aria-hidden="true" />
              <span>1. Create and commit the file</span>
            </h2>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Generate the file below and place it in the repository root. Commit it to the repository&apos;s default branch,
              which is the one DevPulse reads. The project&apos;s Quick Connect settings tab has the same generator,
              prefilled with the project name and your owner.
            </p>
            <DevpulseManifestGenerator
              defaultEcosystems={["npm", "github-actions"]}
              initialFormat="yaml"
            />
          </section>

          <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-6 space-y-4">
            <h2 className="text-lg font-bold text-white">2. Field reference</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-zinc-400 border-b border-zinc-800">
                  <tr>
                    <th scope="col" className="py-2 pr-4 font-semibold">Key</th>
                    <th scope="col" className="py-2 pr-4 font-semibold">Type</th>
                    <th scope="col" className="py-2 font-semibold">Meaning</th>
                  </tr>
                </thead>
                <tbody className="text-zinc-300">
                  {FIELDS.map((field) => (
                    <tr key={field.name} className="border-b border-zinc-800/60 align-top">
                      <td className="py-2 pr-4 font-mono text-cyan-200">{field.name}</td>
                      <td className="py-2 pr-4 font-mono text-zinc-400">{field.type}</td>
                      <td className="py-2 leading-relaxed">{field.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-6 space-y-4">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <ShieldCheck className="w-4 h-4 text-emerald-300" aria-hidden="true" />
              <span>3. How gates are graded</span>
            </h2>
            <p className="text-xs text-zinc-300 leading-relaxed">
              A service earns <span className="text-emerald-300">Gold</span> only when every graded gate passes. Any
              gate without data fails, so a service is never graded as passing on missing information.
            </p>
            <ul className="space-y-2">
              {GATES.map((gate) => (
                <li key={gate.name} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
                  <code className="font-mono text-cyan-200">{gate.name}</code>
                  <span
                    className={
                      gate.status === "Graded"
                        ? "px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-300"
                        : "px-2 py-0.5 rounded-md bg-zinc-800 border border-zinc-700 text-zinc-300"
                    }
                  >
                    {gate.status}
                  </span>
                  <span className="text-zinc-400 leading-relaxed">{gate.detail}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-6 space-y-3">
            <h2 className="text-lg font-bold text-white">4. Read the scorecard</h2>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Sign in and open the project to see its scorecard. The API is{" "}
              <code className="text-cyan-300">GET /api/v1/idp/scorecard?projectId=&lt;id&gt;</code>. If the repository
              has no <code className="text-cyan-300">devpulse.yaml</code>, the API returns 404 and nothing is graded.
            </p>
          </section>
        </main>
      </div>
    </div>
  );
}
