import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { DashboardAuthGate } from "@/components/dashboard/DashboardAuthGate";
import { DashboardOnboardingView } from "@/components/dashboard/DashboardOnboardingView";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function DashboardOnboardingPage() {
  const user = await getCurrentUser();
  if (!user) {
    return <DashboardAuthGate />;
  }

  const existing = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.userId, user.id))
    .limit(1);

  if (!user.githubUsername) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-200 flex flex-col items-center justify-center gap-3 p-6">
        <p className="text-sm">Your account does not have a verified username yet.</p>
        <Link href="/dashboard" className="text-xs text-indigo-400 hover:underline">
          Return to Dashboard
        </Link>
      </div>
    );
  }

  return (
    <DashboardOnboardingView
      user={{
        githubUsername: user.githubUsername,
        name: user.name ?? null,
        avatarUrl: user.avatarUrl ?? null,
      }}
      hasExistingProjects={existing.length > 0}
    />
  );
}
