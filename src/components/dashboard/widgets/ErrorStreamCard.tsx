"use client";

import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  AlertOctagon,
  CheckCircle2,
  ChevronRight,
  X,
  Terminal,
  Clock,
  ShieldAlert,
  HardDrive,
  Paperclip,
  Download,
  Loader2,
  Play,
  RotateCcw,
  EyeOff,
  Layers,
  Code2,
  Sparkles,
  TrendingDown,
  Workflow,
  GitBranch,
  GitPullRequest,
  MessageSquarePlus,
  ScrollText,
  Smartphone,
  Copy,
  Check,
  Radio,
  UserCheck,
  Sliders,
} from "lucide-react";
import Link from "next/link";
import { formatDate, formatTime } from "@/lib/utils/format";
import { RelativeTime } from "@/components/ui/RelativeTime";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { maskApiKey } from "@/lib/security/mask-key";
import { useDevPulseLiveStream } from "@/hooks/useDevPulseLiveStream";
import { ActionableEmptyState } from "../ui/DashboardStates";
import { resolveTriageKeyboardCommand } from "@/lib/crashes/triage-shortcuts";
import { classifyFunnelStep } from "@/lib/crashes/impact";
import type { CrashTriageDetail } from "@/lib/crashes/triage-correlator";

export interface ErrorEventItem {
  id: string;
  errorName: string;
  message: string;
  stackTrace?: string | null;
  runtime: string;
  version?: string | null;
  os?: string | null;
  environment?: string | null;
  status: "unresolved" | "resolved" | "ignored" | "pending_release";
  assignedTo?: string | null;
  attachmentUrl?: string | null;
  r2ObjectKey?: string | null;
  payloadSizeBytes?: number;
  storageProvider?: string | null;
  reporterEmail?: string | null;
  breadcrumbsJson?: string | null;
  commitSha?: string | null;
  traceId?: string | null;
  aiGroupKey?: string | null;
  aiGroupTitle?: string | null;
  aiRootCause?: string | null;
  aiFixSuggestion?: string | null;
  aiCodeSnippet?: string | null;
  isRegression?: boolean;
  affectedUsersCount?: number;
  countryCode?: string | null;
  routePath?: string | null;
  estimatedLostRevenueCents?: number;
  impactScore?: number;
  platform?: string;
  errorCategory?: string;
  deviceModel?: string | null;
  appBuild?: string | null;
  flagKey?: string | null;
  flagVariant?: string | null;
  githubIssueNumber?: number | null;
  githubIssueUrl?: string | null;
  githubPrNumber?: number | null;
  githubPrUrl?: string | null;
  createdAt: string;
}

interface IssueGroup {
  fingerprint: string;
  errorName: string;
  aiGroupTitle?: string | null;
  latestMessage: string;
  runtime: string;
  status: "unresolved" | "resolved" | "ignored" | "pending_release";
  count: number;
  totalAffectedUsers: number;
  totalLostRevenueCents: number;
  maxImpactScore: number;
  hasRegression: boolean;
  firstSeen: string;
  lastSeen: string;
  assignedTo?: string | null;
  versions: string[];
  oses: string[];
  events: ErrorEventItem[];
  latest: ErrorEventItem;
}

interface ErrorStreamCardProps {
  initialErrors: ErrorEventItem[];
  projectId: string;
  telemetryApiKey?: string;
  countryFilter?: string | null;
  onClearCountryFilter?: () => void;
}

function formatBytesShort(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function groupErrorsIntoIssues(items: ErrorEventItem[]): IssueGroup[] {
  const map = new Map<string, ErrorEventItem[]>();
  for (const err of items) {
    const cleanName = err.errorName.split(":")[0].trim() || "RuntimeError";
    const fp = err.aiGroupKey ? `ai::${err.aiGroupKey}` : `${cleanName}::${err.runtime}`;
    const list = map.get(fp) || [];
    list.push(err);
    map.set(fp, list);
  }

  const groups: IssueGroup[] = [];
  for (const [fingerprint, evs] of map.entries()) {
    const sorted = [...evs].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const latest = sorted[0];
    const earliest = sorted[sorted.length - 1];
    const hasUnresolved = sorted.some((e) => e.status === "unresolved");
    const status: "unresolved" | "resolved" | "ignored" | "pending_release" = hasUnresolved
      ? "unresolved"
      : sorted[0].status;

    const totalAffectedUsers = sorted.reduce(
      (sum, e) => sum + Math.max(1, Number(e.affectedUsersCount || 1)),
      0
    );
    const totalLostRevenueCents = sorted.reduce(
      (sum, e) => sum + Math.max(0, Number(e.estimatedLostRevenueCents || 0)),
      0
    );
    const maxImpactScore = Math.max(...sorted.map((e) => Number(e.impactScore || 0)), 0);
    const hasRegression = sorted.some((e) => Boolean(e.isRegression));
    const aiTitle = sorted.find((e) => e.aiGroupTitle)?.aiGroupTitle || null;

    groups.push({
      fingerprint,
      errorName: latest.errorName.split(":")[0].trim() || latest.errorName,
      aiGroupTitle: aiTitle,
      latestMessage: latest.message,
      runtime: latest.runtime,
      status,
      count: sorted.length,
      totalAffectedUsers,
      totalLostRevenueCents,
      maxImpactScore,
      hasRegression,
      firstSeen: earliest.createdAt,
      lastSeen: latest.createdAt,
      assignedTo: latest.assignedTo || sorted.find((e) => e.assignedTo)?.assignedTo || null,
      versions: Array.from(new Set(sorted.map((e) => e.version).filter(Boolean) as string[])),
      oses: Array.from(new Set(sorted.map((e) => e.os).filter(Boolean) as string[])),
      events: sorted,
      latest,
    });
  }

  return groups.sort(
    (a, b) => new Date(b.lastSeen).getTime() - new Date(a.lastSeen).getTime()
  );
}

export function ErrorStreamCard({
  initialErrors,
  projectId,
  telemetryApiKey,
  countryFilter,
  onClearCountryFilter,
}: ErrorStreamCardProps) {
  const [errors, setErrors] = useState<ErrorEventItem[]>(initialErrors);
  const [liveStream, setLiveStream] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | "unresolved" | "resolved" | "ignored" | "pending_release">("all");
  const [platformFilter, setPlatformFilter] = useState<"all" | "web_backend" | "mobile">("all");
  const [sortMode, setSortMode] = useState<"impact" | "recent" | "frequency" | "regressions">("impact");
  const [analyzingAi, setAnalyzingAi] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState<IssueGroup | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<ErrorEventItem | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number>(0);
  const [selectedFingerprints, setSelectedFingerprints] = useState<Set<string>>(new Set());
  const [simulating, setSimulating] = useState(false);
  const [ingestSettings, setIngestSettings] = useState<{
    ingestSampleRateBp: number;
    quotaAlertPercent: number;
    quota?: { used: number; limit: number; percentUsed: number; alertTriggered: boolean };
  } | null>(null);
  const [savingIngestSettings, setSavingIngestSettings] = useState(false);
  const [linkedTraceSpans, setLinkedTraceSpans] = useState<
    Array<{ id: string; spanName: string; serviceName: string; statusCode: string; startTimeMs: number; durationMs: number }>
  >([]);
  const [loadingTraceSpans, setLoadingTraceSpans] = useState(false);

  const [ghBusy, setGhBusy] = useState(false);
  const [ghStatusMsg, setGhStatusMsg] = useState<string | null>(null);
  const [prNumberInput, setPrNumberInput] = useState("");
  const [trackerOpen, setTrackerOpen] = useState<"linear" | "jira" | null>(null);
  const [trackerTeam, setTrackerTeam] = useState("");
  const [trackerToken, setTrackerToken] = useState("");
  const [trackerUrl, setTrackerUrl] = useState("");
  const [preCrashLogs, setPreCrashLogs] = useState<
    Array<{
      id: string;
      level: string;
      serviceName: string;
      message: string;
      timestampIso: string;
      msBeforeCrash: number;
      within500ms: boolean;
    }>
  >([]);
  const [loadingPreLogs, setLoadingPreLogs] = useState(false);

  const [fullPayload, setFullPayload] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [attachmentSignedUrl, setAttachmentSignedUrl] = useState<string | null>(null);
  const [loadingR2, setLoadingR2] = useState(false);

  const [symbolicating, setSymbolicating] = useState(false);
  const [diagnosingCommit, setDiagnosingCommit] = useState(false);
  const [commitDiagnosis, setCommitDiagnosis] = useState<{
    commitSha: string | null;
    commitUrl: string | null;
    commitAuthor: string | null;
    commitMessage: string | null;
    deploy: { version: string; provider: string; status: string; deployedAt: string } | null;
    changedFiles: Array<{ filename: string; status: string; patch?: string }>;
    flagCorrelation: { flagKey: string; flagVariant: string; exposures: number; isEnabled: boolean; status: string } | null;
    rootCause: string;
    fixSuggestion: string;
    codeSnippet?: string | null;
  } | null>(null);
  const [rollingBackFlag, setRollingBackFlag] = useState(false);
  const [replayIdx, setReplayIdx] = useState<number>(0);
  const [playingReplay, setPlayingReplay] = useState(false);
  const [showFrameworkFrames, setShowFrameworkFrames] = useState(false);
  const [copiedStack, setCopiedStack] = useState(false);
  const [copyingAiFix, setCopyingAiFix] = useState(false);
  const [copiedAiFix, setCopiedAiFix] = useState(false);
  const [triageDetail, setTriageDetail] = useState<CrashTriageDetail | null>(null);
  const [loadingTriage, setLoadingTriage] = useState(false);
  const [symbolicatedResult, setSymbolicatedResult] = useState<{
    symbolicatedCount: number;
    totalFrames: number;
    matchedMaps: string[];
    message?: string;
    frames: Array<{
      raw: string;
      symbolicated: boolean;
      kind: string;
      originalFile?: string;
      originalLine?: number;
      originalColumn?: number;
      functionName?: string;
      codeContext?: Array<{ lineNumber: number; code: string; isTarget: boolean }>;
    }>;
  } | null>(null);

  useEffect(() => {
    setErrors(initialErrors);
  }, [initialErrors]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const eventId = new URLSearchParams(window.location.search).get("eventId")?.trim();
    if (!eventId) return;
    const matched = errors.find((ev) => ev.id === eventId);
    if (matched) {
      setSelectedEvent(matched);
    }
  }, [errors]);

  useEffect(() => {
    if (!projectId || projectId === "prj_ritual_core") return;
    let cancelled = false;
    fetch(`/api/v1/projects/ingest-settings?projectId=${encodeURIComponent(projectId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && typeof d.ingestSampleRateBp === "number") {
          setIngestSettings(d);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const listeningForFirstEvent = errors.length === 0;
  const liveTransport = useDevPulseLiveStream<ErrorEventItem>({
    projectId,
    channel: "crashes",
    enabled: liveStream || listeningForFirstEvent,
    onMessage: (evt) => {
      if (evt.type !== "crash") return;
      const incoming = evt.data;
      setErrors((prev) => {
        if (prev.some((item) => item.id === incoming.id)) return prev;
        return [incoming, ...prev].slice(0, 100);
      });
    },
  });

  useEffect(() => {
    if (!liveStream || liveTransport !== "polling") return;
    const iv = setInterval(async () => {
      try {
        const res = await fetch(`/api/v1/event?project=${encodeURIComponent(projectId)}&limit=25`);
        if (!res.ok) return;
        const d = await res.json();
        if (Array.isArray(d.events)) {
          setErrors(d.events);
        }
      } catch {
        // ignore transient poll failures
      }
    }, 5000);
    return () => clearInterval(iv);
  }, [liveStream, liveTransport, projectId]);

  const issueGroups = useMemo(() => groupErrorsIntoIssues(errors), [errors]);
  const filteredGroups = useMemo(() => {
    let base =
      statusFilter === "all"
        ? issueGroups
        : issueGroups.filter((g) => g.status === statusFilter);
    if (platformFilter === "mobile") {
      base = base.filter((g) => {
        const p = (g.latest.platform || "").toLowerCase();
        return (
          p === "react-native" ||
          p === "flutter" ||
          p === "ios" ||
          p === "android" ||
          ["oom", "anr", "network"].includes((g.latest.errorCategory || "").toLowerCase())
        );
      });
    } else if (platformFilter === "web_backend") {
      base = base.filter((g) => {
        const p = (g.latest.platform || "web").toLowerCase();
        return p !== "react-native" && p !== "flutter" && p !== "ios" && p !== "android";
      });
    }
    if (countryFilter) {
      const targetCountry = countryFilter.toUpperCase();
      base = base.filter((g) =>
        g.events.some((ev) => (ev.countryCode || "US").toUpperCase() === targetCountry)
      );
    }
    return [...base].sort((a, b) => {
      if (sortMode === "impact") {
        if (b.totalLostRevenueCents !== a.totalLostRevenueCents) {
          return b.totalLostRevenueCents - a.totalLostRevenueCents;
        }
        return b.maxImpactScore - a.maxImpactScore;
      }
      if (sortMode === "frequency") return b.count - a.count;
      if (sortMode === "regressions") {
        if (a.hasRegression !== b.hasRegression) return a.hasRegression ? -1 : 1;
      }
      return new Date(b.lastSeen).getTime() - new Date(a.lastSeen).getTime();
    });
  }, [issueGroups, statusFilter, platformFilter, countryFilter, sortMode]);

  useEffect(() => {
    if (filteredGroups.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const cmd = resolveTriageKeyboardCommand({
        key: e.key,
        targetTagName: target?.tagName,
        isContentEditable: target?.isContentEditable,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
      });
      if (!cmd) return;

      if (cmd.type === "close") {
        if (selectedGroup) {
          setSelectedGroup(null);
          setSelectedEvent(null);
        }
        return;
      }

      if (cmd.type === "next" || cmd.type === "prev") {
        e.preventDefault();
        if (selectedGroup) {
          if (filteredGroups.length < 2) return;
          const idx = filteredGroups.findIndex((g) => g.fingerprint === selectedGroup.fingerprint);
          const curIdx = idx === -1 ? 0 : idx;
          const nextIdx =
            cmd.type === "next"
              ? (curIdx + 1) % filteredGroups.length
              : (curIdx - 1 + filteredGroups.length) % filteredGroups.length;
          setFocusedIndex(nextIdx);
          setSelectedGroup(filteredGroups[nextIdx]);
          setSelectedEvent(null);
        } else {
          setFocusedIndex((prev) =>
            cmd.type === "next"
              ? (prev + 1) % filteredGroups.length
              : (prev - 1 + filteredGroups.length) % filteredGroups.length
          );
        }
        return;
      }

      const activeGroup = selectedGroup || filteredGroups[Math.min(focusedIndex, filteredGroups.length - 1)];
      if (!activeGroup) return;

      if (cmd.type === "open" && !selectedGroup) {
        setSelectedGroup(activeGroup);
        setSelectedEvent(activeGroup.latest);
        return;
      }

      const targetIds = activeGroup.events.map((ev) => ev.id);
      if (cmd.type === "resolve") {
        void updateIssueStatus(targetIds, "resolved");
      } else if (cmd.type === "ignore") {
        void updateIssueStatus(targetIds, "ignored");
      } else if (cmd.type === "assign") {
        void promptAssignIssue(targetIds);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const runGeminiAnalyze = async (errorId?: string) => {
    setAnalyzingAi(true);
    try {
      const res = await fetch("/api/v1/crashes/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, errorId }),
      });
      const d = await res.json();
      if (res.ok && Array.isArray(d.results)) {
        const resultMap = new Map<string, { analysis: any; isRegression: boolean }>(
          d.results.map((r: any) => [r.errorId, r])
        );
        setErrors((prev) =>
          prev.map((ev) => {
            const matched = resultMap.get(ev.id);
            if (!matched) return ev;
            return {
              ...ev,
              ...matched.analysis,
              isRegression: matched.isRegression,
            };
          })
        );
        if (selectedEvent && resultMap.has(selectedEvent.id)) {
          const m = resultMap.get(selectedEvent.id)!;
          setSelectedEvent({ ...selectedEvent, ...m.analysis, isRegression: m.isRegression });
        }
      }
    } finally {
      setAnalyzingAi(false);
    }
  };

  const runCommitDiagnose = async (errorId: string) => {
    setDiagnosingCommit(true);
    setCommitDiagnosis(null);
    try {
      const res = await fetch("/api/v1/crashes/diagnose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, errorId, action: "diagnose" }),
      });
      const d = await res.json();
      if (res.ok && d.diagnosis) {
        setCommitDiagnosis(d.diagnosis);
      }
    } finally {
      setDiagnosingCommit(false);
    }
  };

  const triggerFlagRollback = async (flagKey: string) => {
    setRollingBackFlag(true);
    try {
      const res = await fetch("/api/v1/crashes/diagnose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, action: "rollback_flag", flagKey }),
      });
      if (res.ok && commitDiagnosis?.flagCorrelation) {
        setCommitDiagnosis({
          ...commitDiagnosis,
          flagCorrelation: { ...commitDiagnosis.flagCorrelation, isEnabled: false, status: "rolled_back" },
        });
      }
    } finally {
      setRollingBackFlag(false);
    }
  };

  const triggerGitHubAction = async (
    errorItem: ErrorEventItem,
    action: "create_issue" | "link_pr" | "comment_stats" | "create_fix_pr"
  ) => {
    setGhBusy(true);
    setGhStatusMsg(null);
    try {
      const res = await fetch("/api/v1/crashes/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          errorId: errorItem.id,
          action,
          prNumber: action === "link_pr" ? prNumberInput : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGhStatusMsg(data.error || "GitHub action failed");
        return;
      }

      if (action === "create_issue") {
        setErrors((prev) =>
          prev.map((ev) =>
            ev.id === errorItem.id ||
            (errorItem.aiGroupKey && ev.aiGroupKey === errorItem.aiGroupKey)
              ? { ...ev, githubIssueNumber: data.issueNumber, githubIssueUrl: data.issueUrl }
              : ev
          )
        );
        if (selectedEvent?.id === errorItem.id) {
          setSelectedEvent({
            ...selectedEvent,
            githubIssueNumber: data.issueNumber,
            githubIssueUrl: data.issueUrl,
          });
        }
        setGhStatusMsg(`Created Issue #${data.issueNumber}`);
      } else if (action === "link_pr" || action === "create_fix_pr") {
        setErrors((prev) =>
          prev.map((ev) =>
            ev.id === errorItem.id ||
            (errorItem.aiGroupKey && ev.aiGroupKey === errorItem.aiGroupKey)
              ? { ...ev, githubPrNumber: data.prNumber, githubPrUrl: data.prUrl }
              : ev
          )
        );
        if (selectedEvent?.id === errorItem.id) {
          setSelectedEvent({
            ...selectedEvent,
            githubPrNumber: data.prNumber,
            githubPrUrl: data.prUrl,
          });
        }
        setPrNumberInput("");
        setGhStatusMsg(
          action === "create_fix_pr"
            ? `Opened Fix PR #${data.prNumber} on branch ${data.branchName}`
            : `Linked PR #${data.prNumber} (auto-resolves on merge)`
        );
      } else if (action === "comment_stats") {
        setGhStatusMsg("Posted crash telemetry comment to GitHub.");
      }
    } finally {
      setGhBusy(false);
    }
  };

  const [sandboxDraft, setSandboxDraft] = useState<{
    id: string;
    branchName: string;
    title: string;
    unifiedDiff: string;
    sandboxStatus: string;
    redactionsCount: number;
    approvalStatus: string;
    githubPrUrl?: string | null;
  } | null>(null);

  const generateAgentShieldDraft = async (errorItem: ErrorEventItem) => {
    setGhBusy(true);
    setGhStatusMsg(null);
    try {
      const res = await fetch("/api/v1/ai/autofix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_draft",
          projectId,
          errorId: errorItem.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGhStatusMsg(data.error || "AgentShield draft failed");
        return;
      }
      setSandboxDraft(data.draft || null);
      setGhStatusMsg("AgentShield zero-egress draft ready — human approval required before pushing PR.");
    } finally {
      setGhBusy(false);
    }
  };

  const approveAndPushSandboxDraft = async () => {
    if (!sandboxDraft) return;
    setGhBusy(true);
    setGhStatusMsg(null);
    try {
      const res = await fetch("/api/v1/ai/autofix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "approve_and_push",
          projectId,
          draftId: sandboxDraft.id,
          approvedByHuman: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGhStatusMsg(data.error || "Failed to push approved PR");
        return;
      }
      setSandboxDraft((prev) =>
        prev ? { ...prev, approvalStatus: "pushed", githubPrUrl: data.githubPrUrl } : prev
      );
      setGhStatusMsg(`Approved & opened PR #${data.githubPrNumber}`);
    } finally {
      setGhBusy(false);
    }
  };

  useEffect(() => {
    const activeErr = selectedEvent || selectedGroup?.latest || null;
    setSymbolicatedResult(null);
    setGhStatusMsg(null);
    setSandboxDraft(null);
    setPreCrashLogs([]);
    setLinkedTraceSpans([]);
    if (!activeErr) {
      setFullPayload(null);
      setDownloadUrl(null);
      setAttachmentSignedUrl(null);
      return;
    }

    let cancelled = false;
    async function loadPreLogs(errId: string, traceId?: string | null) {
      setLoadingPreLogs(true);
      if (traceId) setLoadingTraceSpans(true);
      try {
        const [logsRes, traceRes] = await Promise.all([
          fetch(`/api/v1/logs?projectId=${encodeURIComponent(projectId)}&aroundErrorId=${encodeURIComponent(errId)}`),
          traceId
            ? fetch(`/api/v1/traces?projectId=${encodeURIComponent(projectId)}&traceId=${encodeURIComponent(traceId)}`)
            : Promise.resolve(null),
        ]);
        const data = await logsRes.json();
        if (logsRes.ok && !cancelled && Array.isArray(data.logs)) {
          setPreCrashLogs(data.logs);
        }
        if (traceRes && traceRes.ok && !cancelled) {
          const td = await traceRes.json();
          if (Array.isArray(td.spans)) setLinkedTraceSpans(td.spans);
        }
      } catch {
        // non-blocking
      } finally {
        if (!cancelled) {
          setLoadingPreLogs(false);
          setLoadingTraceSpans(false);
        }
      }
    }
    loadPreLogs(activeErr.id, activeErr.traceId);

    async function loadR2Assets(errItem: ErrorEventItem) {
      if (!errItem.r2ObjectKey && !errItem.attachmentUrl) {
        setFullPayload(null);
        setDownloadUrl(null);
        setAttachmentSignedUrl(null);
        return;
      }
      setLoadingR2(true);
      try {
        if (errItem.r2ObjectKey) {
          const res = await fetch(
            `/api/v1/storage/attachment?eventId=${encodeURIComponent(errItem.id)}&kind=payload`
          );
          if (res.ok && !cancelled) {
            const data = await res.json();
            setFullPayload(data.content || errItem.stackTrace || null);
            setDownloadUrl(data.downloadUrl || null);
          }
        }
        if (errItem.attachmentUrl) {
          const res = await fetch(
            `/api/v1/storage/attachment?eventId=${encodeURIComponent(errItem.id)}&kind=attachment`
          );
          if (res.ok && !cancelled) {
            const data = await res.json();
            setAttachmentSignedUrl(data.url || null);
          }
        }
      } catch {
        // fallback cleanly
      } finally {
        if (!cancelled) setLoadingR2(false);
      }
    }

    loadR2Assets(activeErr);
    return () => {
      cancelled = true;
    };
  }, [selectedEvent, selectedGroup]);

  const unresolvedCount = issueGroups.filter((g) => g.status === "unresolved").length;

  const updateIssueStatus = async (
    eventIds: string[],
    nextStatus: "unresolved" | "resolved" | "ignored" | "pending_release",
    e?: React.MouseEvent
  ) => {
    if (e) e.stopPropagation();
    const targetIds = eventIds.slice(0, 100);
    const idSet = new Set(targetIds);
    setErrors((prev) =>
      prev.map((item) => (idSet.has(item.id) ? { ...item, status: nextStatus } : item))
    );
    if (selectedGroup) {
      setSelectedGroup({
        ...selectedGroup,
        status: nextStatus,
        events: selectedGroup.events.map((ev) => ({ ...ev, status: nextStatus })),
      });
    }

    await fetch("/api/v1/event", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventIds: targetIds, projectId, status: nextStatus }),
    }).catch(() => {});
  };

  const assignIssueToOwner = async (eventIds: string[], assignee: string | null, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const clean = assignee ? assignee.trim() || null : null;
    const targetIds = eventIds.slice(0, 100);
    const idSet = new Set(targetIds);
    setErrors((prev) =>
      prev.map((item) => (idSet.has(item.id) ? { ...item, assignedTo: clean } : item))
    );
    if (selectedGroup) {
      setSelectedGroup({
        ...selectedGroup,
        assignedTo: clean,
        events: selectedGroup.events.map((ev) => ({ ...ev, assignedTo: clean })),
      });
    }

    await fetch("/api/v1/event", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventIds: targetIds, projectId, assignedTo: clean }),
    }).catch(() => {});
  };

  const promptAssignIssue = async (eventIds: string[], e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const currentAssignee = selectedGroup?.assignedTo;
    const nextAssignee = currentAssignee ? null : "maintainers";
    await assignIssueToOwner(eventIds, nextAssignee);
  };

  const updateProjectIngestConfig = async (next: { ingestSampleRateBp?: number; quotaAlertPercent?: number }) => {
    if (!ingestSettings) return;
    setSavingIngestSettings(true);
    const merged = {
      ingestSampleRateBp: next.ingestSampleRateBp ?? ingestSettings.ingestSampleRateBp,
      quotaAlertPercent: next.quotaAlertPercent ?? ingestSettings.quotaAlertPercent,
    };
    try {
      const res = await fetch("/api/v1/projects/ingest-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, ...merged }),
      });
      if (res.ok) {
        setIngestSettings((prev) => (prev ? { ...prev, ...merged } : prev));
      }
    } finally {
      setSavingIngestSettings(false);
    }
  };

  const simulateCrashEvent = async () => {
    setSimulating(true);
    try {
      const sampleStack = [
        "TypeError: Cannot read properties of undefined (reading 'sessionToken')",
        "    at AuthVerifier.verifySession (src/auth/verifier.ts:84:19)",
        "    at processRequest (src/edge/router.ts:142:11)",
        "    at async Object.fetch (src/worker.ts:38:5)",
      ].join("\n");

      const sampleCrumbs = [
        { timestamp: new Date(Date.now() - 3200).toISOString(), category: "ui.click", level: "info", message: "Clicked <button> Verify Telemetry" },
        { timestamp: new Date(Date.now() - 1400).toISOString(), category: "http", level: "warning", message: "GET /api/v1/session -> 401" },
        { timestamp: new Date().toISOString(), category: "console", level: "error", message: "AuthVerifier threw SessionVerificationError" },
      ];

      const res = await fetch("/api/v1/crashes/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      if (res.ok) {
        const d = await res.json();
        const synthetic: ErrorEventItem = {
          id: d.eventId || `err_${Date.now()}`,
          errorName: "SessionVerificationError",
          message: "Simulated telemetry beacon verified from DevPulse Dashboard",
          stackTrace: sampleStack,
          runtime: "node 22.x",
          version: "v1.0.0",
          commitSha: "f5b5fc4",
          breadcrumbsJson: JSON.stringify(sampleCrumbs),
          os: typeof navigator !== "undefined" ? navigator.platform : "Edge",
          environment: "production",
          status: "unresolved",
          createdAt: new Date().toISOString(),
        };
        setErrors((prev) => [synthetic, ...prev]);
      }
    } finally {
      setSimulating(false);
    }
  };

  const testBeaconCommand = `curl -X POST ${PUBLIC_APP_URL}/api/v1/event -H "Content-Type: application/json" -d '{"apiKey":"${maskApiKey(telemetryApiKey, "YOUR_KEY")}","errorName":"UnhandledError","runtime":"node","message":"Crash report test"}'`;

  const inspectedEvent = selectedEvent || selectedGroup?.latest || null;
  const inspectedEventId = inspectedEvent?.id || null;

  const handleCopyAiFixContext = async (ev: ErrorEventItem) => {
    setCopyingAiFix(true);
    try {
      const demoParam = projectId === "prj_ritual_core" ? "&demo=1" : "";
      const res = await fetch(
        `/api/v1/crashes/triage?projectId=${encodeURIComponent(projectId)}&errorId=${encodeURIComponent(ev.id)}&includeDiff=1${demoParam}`
      );
      const data = res.ok ? await res.json().catch(() => null) : null;
      const lines: string[] = [
        `# Fix Production Crash: ${data?.errorName || ev.errorName}`,
        `- Message: ${data?.message || ev.message}`,
        `- Runtime / Release: ${data?.runtime || ev.runtime || "unknown"} / ${data?.version || ev.version || "unreleased"}`,
        `- Route: ${data?.routePath || ev.routePath || "/"}`,
      ];
      if (data?.funnelStepLabel) {
        const lostUsd = Math.round((data.businessImpact?.estimatedLostRevenueCents || 0) / 100);
        lines.push(`- Business Impact: ${data.funnelStepLabel} (~$${lostUsd} at risk)`);
      }
      if (data?.suspectCommit) {
        lines.push(
          `- Suspect Commit: ${data.suspectCommit.commitSha || data.suspectCommit.version} (${data.suspectCommit.message || ""})`
        );
      }
      if (Array.isArray(data?.activeFeatureFlags) && data.activeFeatureFlags.length > 0) {
        lines.push(
          `- Active Feature Flags: ${data.activeFeatureFlags
            .map((f: { key: string; isEnabled: boolean; rolloutPercent: number }) => `${f.key}=${f.isEnabled ? "on" : "off"}@${f.rolloutPercent}%`)
            .join(", ")}`
        );
      }
      const stack = data?.symbolicatedStack || ev.stackTrace || "";
      if (stack) {
        lines.push("", "## Stack Trace", "```", stack, "```");
      }
      if (Array.isArray(data?.commitDiff?.files) && data.commitDiff.files.length > 0) {
        lines.push("", `## Suspect Commit Diff (${data.commitDiff.commitSha})`);
        for (const f of data.commitDiff.files.slice(0, 5)) {
          lines.push(`### ${f.filename} (${f.status}, +${f.additions}/-${f.deletions})`);
          if (f.patch) {
            lines.push("```diff", String(f.patch).slice(0, 1200), "```");
          }
        }
      }
      if (Array.isArray(data?.sessionTrail) && data.sessionTrail.length > 0) {
        lines.push(
          "",
          "## Preceding Session Trail",
          ...data.sessionTrail
            .slice(-6)
            .map((s: { category: string; label: string }) => `- [${s.category}] ${s.label}`)
        );
      }
      if (data?.aiPromptHint) {
        lines.push("", "## Task", String(data.aiPromptHint));
      } else {
        lines.push(
          "",
          "## Task",
          "Diagnose the root cause from the stack trace and commit diff, propose a minimal safe fix, and write a regression test."
        );
      }
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedAiFix(true);
      setTimeout(() => setCopiedAiFix(false), 2000);
    } catch {
      setGhStatusMsg("Could not copy AI Fix Context to clipboard.");
    } finally {
      setCopyingAiFix(false);
    }
  };

  useEffect(() => {
    if (!inspectedEventId || !projectId) {
      setTriageDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingTriage(true);
    const demoParam = projectId === "prj_ritual_core" ? "&demo=1" : "";
    fetch(
      `/api/v1/crashes/triage?projectId=${encodeURIComponent(projectId)}&errorId=${encodeURIComponent(inspectedEventId)}${demoParam}`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && d.errorId) {
          setTriageDetail(d as CrashTriageDetail);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingTriage(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inspectedEventId, projectId]);

  return (
    <div className="flex flex-col h-full justify-between p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800/80 shadow-lg shadow-black/40 hover:border-zinc-700/80 transition">
      <div>
        <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-950/80 border border-amber-800/60 flex items-center justify-center text-amber-400">
              <AlertOctagon className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-semibold text-white text-base leading-tight flex items-center gap-2">
                <span>Sentry Issue Stream</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">
                  {issueGroups.length} issues
                </span>
              </h3>
              <p className="text-xs text-zinc-400">
                Fingerprinted crash grouping &bull; R2 stack trace offload
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setLiveStream((prev) => !prev)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition ${
                liveStream
                  ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
                  : "bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-zinc-200"
              }`}
              title="Stream incoming crashes in real time via WebSocket"
            >
              <Radio className={`w-3 h-3 ${liveStream ? "text-emerald-400 animate-pulse" : "text-zinc-400"}`} />
              <span>
                {!liveStream
                  ? "Live"
                  : liveTransport === "websocket"
                  ? "Live WS"
                  : liveTransport === "connecting"
                  ? "Connecting"
                  : "Live (5s)"}
              </span>
            </button>
            <button
              type="button"
              disabled={simulating}
              onClick={simulateCrashEvent}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] font-medium text-zinc-200 transition disabled:opacity-50"
              title="Send a live crash event to verify telemetry & alerts"
            >
              {simulating ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Play className="w-3 h-3 text-emerald-400" />
              )}
              <span>Test Crash</span>
            </button>
            <span
              className={`text-xs px-2.5 py-1 rounded-full font-medium ${
                unresolvedCount > 0
                  ? "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                  : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
              }`}
            >
              {unresolvedCount > 0 ? `${unresolvedCount} Unresolved` : "All Clear"}
            </span>
          </div>
        </div>

        {/* Status & Business Impact Priority Filter Bar */}
        {errors.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1 bg-zinc-950/80 p-1 rounded-xl border border-zinc-800 w-fit text-[11px]">
                {(["all", "unresolved", "pending_release", "resolved", "ignored"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setStatusFilter(tab)}
                    className={`px-2.5 py-1 rounded-lg capitalize font-medium transition ${
                      statusFilter === tab
                        ? "bg-indigo-600 text-white"
                        : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    {tab === "pending_release" ? "Pending Release" : tab}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 bg-zinc-950/80 p-1 rounded-xl border border-zinc-800 w-fit text-[11px]">
                {(
                  [
                    { id: "all", label: "All Platforms" },
                    { id: "web_backend", label: "Web / API" },
                    { id: "mobile", label: "Mobile (RN/Flutter)" },
                  ] as const
                ).map((pf) => (
                  <button
                    key={pf.id}
                    type="button"
                    onClick={() => setPlatformFilter(pf.id)}
                    className={`px-2 py-1 rounded-lg font-medium transition ${
                      platformFilter === pf.id
                        ? "bg-cyan-700 text-white"
                        : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    {pf.label}
                  </button>
                ))}
              </div>
              {countryFilter && (
                <button
                  type="button"
                  onClick={onClearCountryFilter}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-200 text-[11px] font-mono hover:bg-amber-500/30 transition"
                  title="Clear region filter"
                >
                  <span>Region: {countryFilter}</span>
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={analyzingAi}
                onClick={() => runGeminiAnalyze()}
                className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-purple-600/20 hover:bg-purple-600/35 border border-purple-500/40 text-purple-200 text-[11px] font-semibold transition disabled:opacity-50"
              >
                {analyzingAi ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                <span>AI Group &amp; RCA</span>
              </button>
              <select
                aria-label="Sort crash stream"
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as any)}
                className="px-2.5 py-1 rounded-xl bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-200"
              >
                <option value="impact">Priority: Estimated Revenue at Risk</option>
                <option value="regressions">Priority: Regressions First</option>
                <option value="frequency">Sort: Crash Count</option>
                <option value="recent">Sort: Most Recent</option>
              </select>
            </div>
          </div>
        )}

        {/* Ingestion Sampling & Quota Alert Bar */}
        {ingestSettings && (
          <div className="mb-3 px-3 py-2 rounded-xl bg-zinc-950/75 border border-zinc-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-zinc-400 font-medium">
                <Sliders className="w-3 h-3 text-indigo-400" />
                <span>Sample:</span>
              </span>
              <select
                aria-label="Ingestion sample rate"
                disabled={savingIngestSettings}
                value={ingestSettings.ingestSampleRateBp}
                onChange={(e) => void updateProjectIngestConfig({ ingestSampleRateBp: Number(e.target.value) })}
                className="px-2 py-0.5 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-200 font-mono"
              >
                <option value={10000}>100% (All)</option>
                <option value={5000}>50%</option>
                <option value={2500}>25%</option>
                <option value={1000}>10%</option>
                <option value={100}>1%</option>
              </select>
              <span className="text-zinc-400">Quota Alert @</span>
              <select
                aria-label="Quota alert threshold"
                disabled={savingIngestSettings}
                value={ingestSettings.quotaAlertPercent}
                onChange={(e) => void updateProjectIngestConfig({ quotaAlertPercent: Number(e.target.value) })}
                className="px-2 py-0.5 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-200 font-mono"
              >
                <option value={70}>70%</option>
                <option value={80}>80%</option>
                <option value={90}>90%</option>
                <option value={95}>95%</option>
              </select>
            </div>
            <div className="flex items-center gap-2 font-mono">
              {ingestSettings.quota && (
                <span
                  className={`px-2 py-0.5 rounded-full border text-[10px] ${
                    ingestSettings.quota.alertTriggered
                      ? "bg-amber-500/20 border-amber-500/40 text-amber-300"
                      : "bg-zinc-900 border-zinc-800 text-zinc-400"
                  }`}
                >
                  {ingestSettings.quota.used.toLocaleString()} / {ingestSettings.quota.limit.toLocaleString()} ({ingestSettings.quota.percentUsed}%)
                </span>
              )}
              <span className="hidden sm:inline text-[10px] text-zinc-400">
                Keys: J/K nav • R resolve • I ignore • A assign
              </span>
            </div>
          </div>
        )}

        {/* Bulk Selection Triage Bar */}
        {selectedFingerprints.size > 0 && (
          <div className="mb-3 px-3 py-2 rounded-xl bg-indigo-950/40 border border-indigo-500/40 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-indigo-200">
              {selectedFingerprints.size} issue group(s) selected
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {(() => {
                const selectedEventIds = filteredGroups
                  .filter((g) => selectedFingerprints.has(g.fingerprint))
                  .flatMap((g) => g.events.map((ev) => ev.id));
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void updateIssueStatus(selectedEventIds, "resolved");
                        setSelectedFingerprints(new Set());
                      }}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold"
                    >
                      Resolve Selected
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void updateIssueStatus(selectedEventIds, "ignored");
                        setSelectedFingerprints(new Set());
                      }}
                      className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-zinc-200 text-[11px] font-semibold"
                    >
                      Ignore Selected
                    </button>
                    <button
                      type="button"
                      onClick={() => void promptAssignIssue(selectedEventIds)}
                      className="px-2.5 py-1 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-500/40 text-indigo-200 text-[11px] font-semibold flex items-center gap-1"
                    >
                      <UserCheck className="w-3 h-3" />
                      <span>Assign</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedFingerprints(new Set())}
                      className="px-2 py-1 rounded-lg text-zinc-400 hover:text-white text-[11px]"
                    >
                      Clear
                    </button>
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {/* Grouped Issues List */}
        {filteredGroups.length === 0 ? (
          <ActionableEmptyState
            icon={<CheckCircle2 className="w-5 h-5 text-emerald-400" />}
            title={errors.length === 0 ? "Zero Crashes Recorded" : `No ${statusFilter} issues`}
            description="Connect the DevPulse SDK (Node, Python, Rust, React/Electron, or CLI) or send a test crash to verify end-to-end ingest."
            sdkSnippet={testBeaconCommand}
            listeningIndicator={{
              active: errors.length === 0,
              transport: liveTransport,
              label: "Listening for first event…",
            }}
            primaryLabel="Send Test Crash"
            primaryBusy={simulating}
            onPrimaryAction={simulateCrashEvent}
          />
        ) : (
          <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
            {filteredGroups.map((group, groupIdx) => {
              const isChecked = selectedFingerprints.has(group.fingerprint);
              const isFocused = focusedIndex === groupIdx;
              return (
              <div
                key={group.fingerprint}
                onClick={() => {
                  setFocusedIndex(groupIdx);
                  setSelectedGroup(group);
                  setSelectedEvent(group.latest);
                }}
                className={`p-3 rounded-xl border transition cursor-pointer text-left flex items-start justify-between gap-3 ${
                  isFocused
                    ? "ring-1 ring-indigo-500/70 border-indigo-500/60 bg-zinc-950"
                    : group.status === "resolved"
                    ? "bg-zinc-950/65 border-zinc-800/70 hover:border-zinc-700"
                    : "bg-zinc-950/80 border-zinc-800 hover:border-indigo-500/40"
                }`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  aria-label={`Select ${group.errorName}`}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    setSelectedFingerprints((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(group.fingerprint);
                      else next.delete(group.fingerprint);
                      return next;
                    });
                  }}
                  className="mt-1 rounded border-zinc-700 bg-zinc-900 text-indigo-500 focus:ring-indigo-500 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 mb-1">
                    <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-red-950/80 border border-red-800/60 text-red-300 font-semibold truncate max-w-[190px]">
                      {group.errorName}
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-mono">
                      &times;{group.count}
                    </span>
                    <span className="text-[10px] text-zinc-400 px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800">
                      {group.runtime}
                    </span>
                    {group.latest.platform && group.latest.platform !== "web" && (
                      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-300 border border-sky-500/30 font-mono uppercase">
                        <Smartphone className="w-2.5 h-2.5" />
                        <span>{group.latest.platform}</span>
                      </span>
                    )}
                    {group.latest.errorCategory && group.latest.errorCategory !== "exception" && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-950/80 text-rose-200 border border-rose-700/60 uppercase font-mono">
                        {group.latest.errorCategory}
                      </span>
                    )}
                    {group.latest.flagKey && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30 font-mono">
                        flag:{group.latest.flagKey}={group.latest.flagVariant || "on"}
                      </span>
                    )}
                    {group.latest.githubIssueNumber && (
                      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 border border-zinc-700 font-mono">
                        <GitBranch className="w-2.5 h-2.5 text-emerald-400" />
                        #{group.latest.githubIssueNumber}
                      </span>
                    )}
                    {group.latest.githubPrNumber && (
                      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-mono">
                        <GitPullRequest className="w-2.5 h-2.5" />
                        PR #{group.latest.githubPrNumber}
                      </span>
                    )}
                    {group.hasRegression && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/40 uppercase">
                        Regression
                      </span>
                    )}
                    {group.totalLostRevenueCents > 0 && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
                        <TrendingDown className="w-2.5 h-2.5 text-red-400" />
                        <span>
                          {group.totalAffectedUsers.toLocaleString()} users &bull; est. $
                          {Math.round(group.totalLostRevenueCents / 100).toLocaleString()} at risk
                        </span>
                      </span>
                    )}
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-200 border border-amber-500/25">
                      {classifyFunnelStep(group.latest.routePath, group.latestMessage).funnelStepLabel}
                    </span>
                    {group.assignedTo && (
                      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-mono">
                        <UserCheck className="w-2.5 h-2.5" />@{group.assignedTo}
                      </span>
                    )}
                    {group.latest.traceId && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/25">
                        <Workflow className="w-2.5 h-2.5" />
                        <span>Trace</span>
                      </span>
                    )}
                    {group.latest.r2ObjectKey && (
                      <span className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-300 border border-purple-500/20 font-mono">
                        <HardDrive className="w-2.5 h-2.5" />
                        <span>{formatBytesShort(group.latest.payloadSizeBytes) || "R2"}</span>
                      </span>
                    )}
                    {group.latest.attachmentUrl && (
                      <Paperclip className="w-3 h-3 text-cyan-400" />
                    )}
                  </div>
                  <p className="text-xs text-zinc-200 font-medium truncate">
                    {group.aiGroupTitle || group.latestMessage}
                  </p>
                  <div className="flex items-center gap-3 text-[10px] text-zinc-400 mt-1">
                    {group.oses[0] && <span>OS: {group.oses.join(", ")}</span>}
                    <span className="flex items-center gap-1 text-zinc-400">
                      <Clock className="w-3 h-3" aria-hidden="true" />
                      <RelativeTime timestamp={group.lastSeen} prefix="Last seen" />
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0 pt-1">
                  {group.status === "unresolved" && (
                    <button
                      onClick={(e) =>
                        updateIssueStatus(
                          group.events.map((ev) => ev.id),
                          "resolved",
                          e
                        )
                      }
                      title="Resolve Issue"
                      className="text-zinc-400 hover:text-emerald-400 p-1 rounded hover:bg-zinc-800 transition"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                    </button>
                  )}
                  <ChevronRight className="w-4 h-4 text-zinc-600" />
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="mt-3 pt-2 flex items-center justify-between text-[11px] text-zinc-400 border-t border-zinc-800/40">
        <span>SHA-256 Auth &bull; 500 req/min rate-limited</span>
        <span className="text-zinc-400 font-mono text-[10px]">POST /api/v1/event</span>
      </div>

      {/* Sentry-Grade Issue Detail Modal (Portaled to document.body to escape grid stacking contexts) */}
      {selectedGroup &&
        inspectedEvent &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            onClick={() => {
              setSelectedGroup(null);
              setSelectedEvent(null);
            }}
            className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-5xl bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl p-4 sm:p-6 text-left relative max-h-[90vh] overflow-hidden flex flex-col"
            >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-4 pb-3 border-b border-zinc-800 shrink-0">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="w-9 h-9 rounded-xl bg-red-950 border border-red-800 flex items-center justify-center text-red-400 shrink-0">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-bold text-white text-base break-words">{selectedGroup.errorName}</h3>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      {selectedGroup.count} occurrences
                    </span>
                    <span className="text-[10px] uppercase px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 font-semibold">
                      {selectedGroup.status}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    First seen <RelativeTime timestamp={selectedGroup.firstSeen} /> &bull; Latest{" "}
                    <RelativeTime timestamp={inspectedEvent.createdAt} /> ({formatDate(inspectedEvent.createdAt)}{" "}
                    {formatTime(inspectedEvent.createdAt)})
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-1.5 flex-wrap shrink-0">
                {selectedGroup.status !== "resolved" ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        updateIssueStatus(
                          selectedGroup.events.map((ev) => ev.id),
                          "resolved"
                        )
                      }
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-500 text-white text-xs font-semibold transition"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Resolve</span>
                    </button>
                    {selectedGroup.status !== "pending_release" && (
                      <button
                        type="button"
                        onClick={() =>
                          updateIssueStatus(
                            selectedGroup.events.map((ev) => ev.id),
                            "pending_release"
                          )
                        }
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-semibold transition"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>Pending Release</span>
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      updateIssueStatus(
                        selectedGroup.events.map((ev) => ev.id),
                        "unresolved"
                      )
                    }
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reopen</span>
                  </button>
                )}
                {selectedGroup.status !== "ignored" && (
                  <button
                    type="button"
                    onClick={() =>
                      updateIssueStatus(
                        selectedGroup.events.map((ev) => ev.id),
                        "ignored"
                      )
                    }
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium transition"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Ignore</span>
                  </button>
                )}
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-[10px] font-mono text-zinc-400">
                  j/k next &bull; Esc close
                </span>
                <button
                  onClick={() => {
                    setSelectedGroup(null);
                    setSelectedEvent(null);
                  }}
                  className="text-zinc-400 hover:text-white p-1.5 rounded-lg hover:bg-zinc-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Event Selector if multiple occurrences */}
            {selectedGroup.events.length > 1 && (
              <div className="flex items-center gap-2 mb-3 overflow-x-auto pb-1">
                <span className="text-[11px] text-zinc-400 flex items-center gap-1 shrink-0">
                  <Layers className="w-3 h-3" /> Occurrences:
                </span>
                {selectedGroup.events.slice(0, 8).map((ev, idx) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => setSelectedEvent(ev)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-mono shrink-0 transition ${
                      inspectedEvent.id === ev.id
                        ? "bg-indigo-600 text-white"
                        : "bg-zinc-950 border border-zinc-800 text-zinc-400 hover:text-white"
                    }`}
                  >
                    #{selectedGroup.events.length - idx} &bull; {ev.os || ev.runtime}
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs mb-3">
              <div>
                <span className="text-zinc-400 block text-[10px]">Runtime</span>
                <span className="text-zinc-200 font-mono">{inspectedEvent.runtime}</span>
              </div>
              <div>
                <span className="text-zinc-400 block text-[10px]">OS / Platform</span>
                <span className="text-zinc-200 truncate block">{inspectedEvent.os || "Unknown"}</span>
              </div>
              <div>
                <span className="text-zinc-400 block text-[10px]">Version</span>
                <span className="text-zinc-200 font-mono">{inspectedEvent.version || "N/A"}</span>
              </div>
              <div>
                <span className="text-zinc-400 block text-[10px]">Release / Commit</span>
                <span className="text-emerald-300 font-mono">
                  {inspectedEvent.version || "N/A"}
                  {inspectedEvent.commitSha ? ` (${inspectedEvent.commitSha.slice(0, 7)})` : ""}
                </span>
              </div>
            </div>

            {inspectedEvent.breadcrumbsJson && (() => {
              try {
                const crumbs = JSON.parse(inspectedEvent.breadcrumbsJson) as Array<{
                  timestamp?: string;
                  category?: string;
                  level?: string;
                  message?: string;
                  data?: { offsetMs?: number; detail?: string };
                }>;
                if (!Array.isArray(crumbs) || crumbs.length === 0) return null;
                const activeIdx = Math.min(Math.max(0, replayIdx), crumbs.length - 1);
                const activeFrame = crumbs[activeIdx];
                return (
                  <div className="mb-3 p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                        Session Replay &amp; Breadcrumbs ({crumbs.length} frames)
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (playingReplay) {
                              setPlayingReplay(false);
                              return;
                            }
                            setPlayingReplay(true);
                            let cur = 0;
                            setReplayIdx(0);
                            const timer = setInterval(() => {
                              cur += 1;
                              if (cur >= crumbs.length) {
                                clearInterval(timer);
                                setPlayingReplay(false);
                              } else {
                                setReplayIdx(cur);
                              }
                            }, 350);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[10px] font-semibold"
                        >
                          <Play className="w-2.5 h-2.5" />
                          <span>{playingReplay ? "Playing..." : "Replay"}</span>
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, crumbs.length - 1)}
                          value={activeIdx}
                          onChange={(e) => setReplayIdx(Number(e.target.value))}
                          className="w-24 accent-indigo-500"
                          aria-label="Scrub replay frames"
                        />
                      </div>
                    </div>
                    {activeFrame && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-indigo-950/35 border border-indigo-500/30 text-[11px] font-mono text-indigo-200 flex items-center justify-between gap-2">
                        <span className="truncate">
                          Frame #{activeIdx + 1} [{activeFrame.category === "replay" ? activeFrame.level : activeFrame.category}]: {activeFrame.message}
                        </span>
                        {typeof activeFrame.data?.offsetMs === "number" && (
                          <span className="text-[10px] text-indigo-300 shrink-0">
                            {(activeFrame.data.offsetMs / 1000).toFixed(1)}s
                          </span>
                        )}
                      </div>
                    )}
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                      {crumbs.map((c, idx) => (
                        <div
                          key={idx}
                          onClick={() => setReplayIdx(idx)}
                          className={`flex items-center gap-2 text-[11px] font-mono px-1.5 py-0.5 rounded cursor-pointer ${
                            idx === activeIdx ? "bg-indigo-600/20 border border-indigo-500/40" : ""
                          }`}
                        >
                          <span className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-cyan-300 shrink-0">
                            {c.category === "replay" ? `replay:${c.level || "dom"}` : c.category || "log"}
                          </span>
                          <span className="text-zinc-300 truncate flex-1">{c.message}</span>
                          {c.timestamp && (
                            <span className="text-zinc-400 shrink-0">
                              {formatTime(c.timestamp)}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              } catch {
                return null;
              }
            })()}

            <div className="mb-3 space-y-2">
              <p className="text-xs sm:text-sm text-red-300 font-mono bg-red-950/30 p-3 rounded-xl border border-red-900/40">
                {inspectedEvent.message}
              </p>

              {/* Phase 4: Root-Cause Triage — Suspect Commit, Dependency & Preceding User Trail */}
              {(loadingTriage || triageDetail) && (
                <div className="p-3.5 rounded-xl bg-zinc-950 border border-indigo-500/30 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-indigo-300 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Root-Cause Triage &amp; Funnel Attribution</span>
                    </span>
                    {triageDetail && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-200 font-mono text-[10px] font-semibold">
                        Funnel: {triageDetail.funnelStepLabel} &bull; est. $
                        {Math.round(triageDetail.businessImpact.estimatedLostRevenueCents / 100).toLocaleString()} at risk
                      </span>
                    )}
                  </div>

                  {loadingTriage && !triageDetail ? (
                    <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                      <span>Correlating suspect Git commit, package updates &amp; user pageview trail...</span>
                    </div>
                  ) : triageDetail && (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <div className="p-2.5 rounded-lg bg-zinc-900/80 border border-zinc-800 space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                            Suspect Commit / Release
                          </div>
                          {triageDetail.suspectCommit ? (
                            <>
                              <div className="font-mono text-emerald-300 text-[11px]">
                                {triageDetail.suspectCommit.version}
                                {triageDetail.suspectCommit.commitSha
                                  ? ` (${triageDetail.suspectCommit.commitSha.slice(0, 7)})`
                                  : ""}{" "}
                                <span className="text-zinc-500">[{triageDetail.suspectCommit.matchConfidence}]</span>
                              </div>
                              {triageDetail.suspectCommit.message && (
                                <div className="text-[11px] text-zinc-300 truncate">
                                  {triageDetail.suspectCommit.message}
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="text-[11px] text-zinc-500">No tagged commit matched yet.</div>
                          )}
                        </div>

                        <div className="p-2.5 rounded-lg bg-zinc-900/80 border border-zinc-800 space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                            Suspect Stack Packages ({triageDetail.suspectDependencies.length})
                          </div>
                          {triageDetail.suspectDependencies.length > 0 ? (
                            <div className="space-y-1">
                              {triageDetail.suspectDependencies.slice(0, 2).map((dep) => (
                                <div key={`${dep.ecosystem}:${dep.packageName}`} className="text-[11px] font-mono text-rose-300 truncate">
                                  {dep.ecosystem}:{dep.packageName}@{dep.version || "latest"} (risk {dep.riskScore}/100)
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="text-[11px] text-zinc-500">Originates in first-party app code.</div>
                          )}
                        </div>
                      </div>

                      {triageDetail.sessionTrail.length > 0 && (
                        <div className="p-2.5 rounded-lg bg-zinc-900/80 border border-zinc-800 space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                            Preceding Pageviews &amp; User Trail ({triageDetail.sessionTrail.length} steps)
                          </div>
                          <div className="space-y-1 max-h-24 overflow-y-auto">
                            {triageDetail.sessionTrail.map((step, i) => (
                              <div key={i} className="flex items-center justify-between gap-2 text-[11px] font-mono">
                                <span className="truncate text-zinc-200">
                                  <span className="text-cyan-300">[{step.category}]</span> {step.label}
                                </span>
                                <span className="text-zinc-500 shrink-0 text-[10px]">
                                  {formatTime(step.timestamp)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Business Impact + Linked Trace Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  {inspectedEvent.isRegression && (
                    <span className="px-2 py-0.5 rounded-full bg-red-500/20 text-red-300 border border-red-500/40 text-[10px] font-bold uppercase">
                      Regression (Re-appeared after Resolve)
                    </span>
                  )}
                  <span className="font-mono text-emerald-300">
                    Impact: {(inspectedEvent.affectedUsersCount || 1).toLocaleString()} user(s)
                    {inspectedEvent.estimatedLostRevenueCents
                      ? ` • est. $${Math.round(inspectedEvent.estimatedLostRevenueCents / 100).toLocaleString()} at risk (assumed ARPU)`
                      : ""}
                    {inspectedEvent.routePath ? ` on ${inspectedEvent.routePath}` : ""}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {inspectedEvent.traceId && (
                    <Link
                      href={`/dashboard/traces?project=${encodeURIComponent(projectId)}&traceId=${encodeURIComponent(inspectedEvent.traceId)}`}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/40 text-cyan-200 text-[11px] font-semibold"
                    >
                      <Workflow className="w-3 h-3" />
                      <span>View OTEL Trace &rarr;</span>
                    </Link>
                  )}
                  <button
                    type="button"
                    disabled={analyzingAi}
                    onClick={() => runGeminiAnalyze(inspectedEvent.id)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-600/20 hover:bg-purple-600/35 border border-purple-500/40 text-purple-200 text-[11px] font-semibold"
                  >
                    {analyzingAi ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                    <span>Analyze with Gemini</span>
                  </button>
                  <button
                    type="button"
                    disabled={diagnosingCommit}
                    onClick={() => runCommitDiagnose(inspectedEvent.id)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-200 text-[11px] font-semibold"
                  >
                    {diagnosingCommit ? <Loader2 className="w-3 h-3 animate-spin" /> : <GitBranch className="w-3 h-3" />}
                    <span>Diagnose Commit</span>
                  </button>
                </div>
              </div>

              {/* Commit-to-Crash AI Regression Correlation + 1-Click Flag Rollback */}
              {commitDiagnosis && (
                <div className="p-3.5 rounded-xl bg-rose-950/25 border border-rose-500/40 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-rose-200 flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5 text-rose-400" />
                      <span>Commit-to-Crash Regression Correlation</span>
                    </div>
                    {commitDiagnosis.commitSha && (
                      <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-amber-300">
                        commit {commitDiagnosis.commitSha.slice(0, 7)}
                        {commitDiagnosis.deploy ? ` • ${commitDiagnosis.deploy.version}` : ""}
                      </span>
                    )}
                  </div>
                  {commitDiagnosis.commitMessage && (
                    <div className="text-[11px] font-mono text-zinc-300">
                      {commitDiagnosis.commitAuthor ? `@${commitDiagnosis.commitAuthor}: ` : ""}
                      {commitDiagnosis.commitMessage}
                    </div>
                  )}
                  {commitDiagnosis.changedFiles.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {commitDiagnosis.changedFiles.map((f) => (
                        <span key={f.filename} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-cyan-300">
                          {f.filename} ({f.status})
                        </span>
                      ))}
                    </div>
                  )}
                  {commitDiagnosis.flagCorrelation && (
                    <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
                      <span className="text-[11px] font-mono text-violet-300">
                        Correlated Flag: <strong>{commitDiagnosis.flagCorrelation.flagKey}</strong>={commitDiagnosis.flagCorrelation.flagVariant} ({commitDiagnosis.flagCorrelation.exposures} exposures &bull; {commitDiagnosis.flagCorrelation.status})
                      </span>
                      {commitDiagnosis.flagCorrelation.isEnabled ? (
                        <button
                          type="button"
                          disabled={rollingBackFlag}
                          onClick={() => triggerFlagRollback(commitDiagnosis.flagCorrelation!.flagKey)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-bold disabled:opacity-50"
                        >
                          {rollingBackFlag ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                          <span>1-Click Rollback Flag</span>
                        </button>
                      ) : (
                        <span className="text-[10px] font-bold uppercase text-emerald-300">Rolled Back</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* AI Root Cause & Suggested Fix */}
              {inspectedEvent.aiRootCause && (
                <div className="p-3.5 rounded-xl bg-purple-950/25 border border-purple-700/40 space-y-2 text-xs">
                  <div className="font-bold text-purple-200 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-purple-400" />
                    <span>Why Did This Crash? (AI Root Cause &amp; Fix)</span>
                  </div>
                  <p className="text-zinc-200 leading-relaxed">{inspectedEvent.aiRootCause}</p>
                  {inspectedEvent.aiFixSuggestion && (
                    <p className="text-emerald-300 text-[11px]">
                      <strong>Suggested Fix:</strong> {inspectedEvent.aiFixSuggestion}
                    </p>
                  )}
                  {inspectedEvent.aiCodeSnippet && (
                    <pre className="p-2.5 rounded-lg bg-zinc-950 border border-zinc-800 font-mono text-[11px] text-cyan-200 overflow-x-auto">
                      {inspectedEvent.aiCodeSnippet}
                    </pre>
                  )}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto space-y-3">
              {/* Two-Way GitHub Integration & Mobile Context */}
              <div className="p-3 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-zinc-200 flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Two-Way GitHub Sync</span>
                    </span>
                    {inspectedEvent.deviceModel && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/30 text-sky-300">
                        {inspectedEvent.deviceModel}
                        {inspectedEvent.appBuild ? ` · build ${inspectedEvent.appBuild}` : ""}
                      </span>
                    )}
                    {inspectedEvent.githubIssueUrl && (
                      <a
                        href={inspectedEvent.githubIssueUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:underline"
                      >
                        Issue #{inspectedEvent.githubIssueNumber} &rarr;
                      </a>
                    )}
                    {inspectedEvent.githubPrUrl && (
                      <a
                        href={inspectedEvent.githubPrUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] font-mono px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 hover:underline"
                      >
                        PR #{inspectedEvent.githubPrNumber} (Auto-closes) &rarr;
                      </a>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={copyingAiFix}
                      onClick={() => handleCopyAiFixContext(inspectedEvent)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/40 text-cyan-200 text-[11px] font-semibold disabled:opacity-50"
                    >
                      {copyingAiFix ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : copiedAiFix ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedAiFix ? "Copied AI Fix Context" : "Copy AI Fix Context"}</span>
                    </button>
                    {!inspectedEvent.githubIssueNumber && (
                      <button
                        type="button"
                        disabled={ghBusy}
                        onClick={() => triggerGitHubAction(inspectedEvent, "create_issue")}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold disabled:opacity-50"
                      >
                        <GitBranch className="w-3 h-3" />
                        <span>Create GitHub Issue</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={ghBusy}
                      onClick={() => setTrackerOpen(trackerOpen === "linear" ? null : "linear")}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-200 text-[11px] font-semibold disabled:opacity-50"
                    >
                      <span>Linear</span>
                    </button>
                    <button
                      type="button"
                      disabled={ghBusy}
                      onClick={() => setTrackerOpen(trackerOpen === "jira" ? null : "jira")}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/40 text-blue-200 text-[11px] font-semibold disabled:opacity-50"
                    >
                      <span>Jira</span>
                    </button>
                    {!inspectedEvent.githubPrNumber && (
                      <>
                        <button
                          type="button"
                          disabled={ghBusy}
                          onClick={() => triggerGitHubAction(inspectedEvent, "create_fix_pr")}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-600/20 hover:bg-purple-600/35 border border-purple-500/40 text-purple-200 text-[11px] font-semibold disabled:opacity-50"
                        >
                          <GitPullRequest className="w-3 h-3" />
                          <span>Open Fix PR</span>
                        </button>
                        <button
                          type="button"
                          disabled={ghBusy}
                          onClick={() => generateAgentShieldDraft(inspectedEvent)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold disabled:opacity-50"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>AgentShield Sandbox Diff</span>
                        </button>
                      </>
                    )}
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={prNumberInput}
                        onChange={(e) => setPrNumberInput(e.target.value)}
                        placeholder="PR #"
                        className="w-16 px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px] text-white font-mono"
                      />
                      <button
                        type="button"
                        disabled={ghBusy || !prNumberInput.trim()}
                        onClick={() => triggerGitHubAction(inspectedEvent, "link_pr")}
                        className="flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-200 text-[11px] font-semibold disabled:opacity-50"
                      >
                        <GitPullRequest className="w-3 h-3" />
                        <span>Link PR</span>
                      </button>
                    </div>
                    {(inspectedEvent.githubIssueNumber || inspectedEvent.githubPrNumber) && (
                      <button
                        type="button"
                        disabled={ghBusy}
                        onClick={() => triggerGitHubAction(inspectedEvent, "comment_stats")}
                        className="flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 text-[11px] font-semibold disabled:opacity-50"
                      >
                        <MessageSquarePlus className="w-3 h-3" />
                        <span>Comment Stats</span>
                      </button>
                    )}
                  </div>
                </div>
                {ghStatusMsg && (
                  <p className="text-[11px] text-cyan-300 font-mono">{ghStatusMsg}</p>
                )}
                {trackerOpen && (
                  <div className="p-2.5 rounded-xl bg-zinc-900 border border-indigo-500/30 flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-semibold text-indigo-200 uppercase">{trackerOpen} Sync:</span>
                    {trackerOpen === "jira" && (
                      <input
                        type="url"
                        value={trackerUrl}
                        onChange={(e) => setTrackerUrl(e.target.value)}
                        placeholder="https://org.atlassian.net"
                        className="px-2 py-1 rounded bg-zinc-950 border border-zinc-800 text-white font-mono w-44"
                      />
                    )}
                    <input
                      type="text"
                      value={trackerTeam}
                      onChange={(e) => setTrackerTeam(e.target.value)}
                      placeholder={trackerOpen === "linear" ? "Team UUID" : "Project Key (ENG)"}
                      className="px-2 py-1 rounded bg-zinc-950 border border-zinc-800 text-white font-mono w-32"
                    />
                    <input
                      type="password"
                      value={trackerToken}
                      onChange={(e) => setTrackerToken(e.target.value)}
                      placeholder="API Token"
                      className="px-2 py-1 rounded bg-zinc-950 border border-zinc-800 text-white font-mono w-32"
                    />
                    <button
                      type="button"
                      disabled={ghBusy || !trackerTeam.trim() || !trackerToken.trim()}
                      onClick={async () => {
                        setGhBusy(true);
                        setGhStatusMsg(null);
                        try {
                          const res = await fetch("/api/v1/crashes/issues", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              provider: trackerOpen,
                              projectId,
                              errorId: inspectedEvent.id,
                              teamIdOrKey: trackerTeam,
                              apiToken: trackerToken,
                              instanceUrl: trackerOpen === "jira" ? trackerUrl : undefined,
                            }),
                          });
                          const d = await res.json();
                          if (res.ok && d.issue?.url) {
                            setGhStatusMsg(`Created ${d.issue.externalKey}: ${d.issue.url}`);
                            setTrackerOpen(null);
                          } else {
                            setGhStatusMsg(d.error || `Failed to create ${trackerOpen} issue`);
                          }
                        } finally {
                          setGhBusy(false);
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                    >
                      Create Ticket
                    </button>
                  </div>
                )}
                {sandboxDraft && (
                  <div className="p-3 rounded-xl bg-zinc-900 border border-emerald-500/30 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-emerald-300 font-semibold">
                        Sandbox: {sandboxDraft.sandboxStatus} ({sandboxDraft.redactionsCount} redactions) &bull;{" "}
                        {sandboxDraft.branchName}
                      </span>
                      {sandboxDraft.approvalStatus === "pending_human_approval" && (
                        <button
                          type="button"
                          disabled={ghBusy || sandboxDraft.sandboxStatus === "blocked"}
                          onClick={approveAndPushSandboxDraft}
                          className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold disabled:opacity-50"
                        >
                          Approve &amp; Push PR
                        </button>
                      )}
                      {sandboxDraft.githubPrUrl && (
                        <a
                          href={sandboxDraft.githubPrUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-cyan-300 hover:underline font-mono"
                        >
                          View Pushed PR &rarr;
                        </a>
                      )}
                    </div>
                    <pre
                      tabIndex={0}
                      aria-label="AgentShield unified diff preview"
                      className="text-[11px] font-mono text-zinc-200 bg-zinc-950 p-2.5 rounded-lg overflow-x-auto max-h-40"
                    >
                      {sandboxDraft.unifiedDiff}
                    </pre>
                  </div>
                )}
              </div>

              {/* Side-by-Side Trace Waterfall <-> Pre-Crash Structured Logs */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-zinc-200 flex items-center gap-1.5">
                      <Workflow className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Trace Waterfall</span>
                    </span>
                    {inspectedEvent.traceId && (
                      <Link
                        href={`/dashboard/traces?project=${encodeURIComponent(projectId)}&traceId=${encodeURIComponent(inspectedEvent.traceId)}`}
                        className="text-[11px] text-cyan-300 hover:underline font-medium"
                      >
                        Full Trace &rarr;
                      </Link>
                    )}
                  </div>
                  {loadingTraceSpans ? (
                    <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Loading correlated trace spans...</span>
                    </div>
                  ) : linkedTraceSpans.length === 0 ? (
                    <p className="text-[11px] text-zinc-400">
                      {inspectedEvent.traceId
                        ? `No spans stored yet for trace ${inspectedEvent.traceId}.`
                        : "Attach a W3C traceId from OpenTelemetry SDKs to view distributed waterfall spans alongside crashes."}
                    </p>
                  ) : (
                    (() => {
                      const minStart = Math.min(...linkedTraceSpans.map((s) => s.startTimeMs));
                      const maxEnd = Math.max(...linkedTraceSpans.map((s) => s.startTimeMs + Math.max(1, s.durationMs)));
                      const totalSpanMs = Math.max(1, maxEnd - minStart);
                      return (
                        <div tabIndex={0} aria-label="Linked trace spans" className="space-y-1.5 max-h-36 overflow-y-auto font-mono text-[10px]">
                          {linkedTraceSpans.slice(0, 12).map((sp) => {
                            const leftPct = ((sp.startTimeMs - minStart) / totalSpanMs) * 100;
                            const widthPct = Math.max(4, (Math.max(1, sp.durationMs) / totalSpanMs) * 100);
                            return (
                              <div key={sp.id} className="space-y-0.5">
                                <div className="flex items-center justify-between text-zinc-300">
                                  <span className="truncate">[{sp.serviceName}] {sp.spanName}</span>
                                  <span className={sp.statusCode === "ERROR" ? "text-red-400" : "text-cyan-300"}>
                                    {sp.durationMs}ms
                                  </span>
                                </div>
                                <div className="h-1.5 w-full rounded bg-zinc-900 relative overflow-hidden">
                                  <div
                                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                    className={`absolute top-0 bottom-0 rounded ${
                                      sp.statusCode === "ERROR" ? "bg-red-500" : "bg-cyan-500"
                                    }`}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()
                  )}
                </div>

                <div className="p-3 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-zinc-200 flex items-center gap-1.5">
                      <ScrollText className="w-3.5 h-3.5 text-amber-400" />
                      <span>Pre-Crash Structured Logs (&le;500ms)</span>
                    </span>
                    <Link
                      href={`/dashboard/logs`}
                      className="text-[11px] text-cyan-300 hover:underline font-medium"
                    >
                      Open Log Explorer &rarr;
                    </Link>
                  </div>
                  {loadingPreLogs ? (
                    <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Correlating logs around crash timestamp...</span>
                    </div>
                  ) : preCrashLogs.length === 0 ? (
                    <p className="text-[11px] text-zinc-400">
                      No correlated structured logs ingested in the 2s window before this crash. Send logs via Loki Push API or SDK to inspect them here.
                    </p>
                  ) : (
                    <div tabIndex={0} aria-label="Pre-crash correlated logs" className="space-y-1 max-h-36 overflow-y-auto font-mono text-[11px]">
                      {preCrashLogs.map((l) => (
                        <div
                          key={l.id}
                          className={`flex items-center justify-between gap-2 px-2 py-1 rounded border ${
                            l.within500ms
                              ? "bg-amber-950/35 border-amber-600/40 text-amber-100"
                              : "bg-zinc-900/70 border-zinc-800 text-zinc-300"
                          }`}
                        >
                          <div className="truncate flex items-center gap-2">
                            <span className="text-[10px] uppercase font-bold text-amber-300">
                              {l.level}
                            </span>
                            <span className="text-zinc-400">[{l.serviceName}]</span>
                            <span className="truncate">{l.message}</span>
                          </div>
                          <span className="shrink-0 text-[10px] text-amber-300">
                            {l.msBeforeCrash >= 0 ? `-${l.msBeforeCrash}ms` : `+${Math.abs(l.msBeforeCrash)}ms`}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs text-zinc-400 font-medium flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Stack Trace Frames &amp; Diagnostics</span>
                    {inspectedEvent.r2ObjectKey && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30 font-mono">
                        {formatBytesShort(inspectedEvent.payloadSizeBytes)} via {inspectedEvent.storageProvider || "R2"}
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={symbolicating || (!inspectedEvent.stackTrace && !fullPayload)}
                      onClick={async () => {
                        setSymbolicating(true);
                        try {
                          const res = await fetch("/api/v1/telemetry/symbolicate", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              projectId,
                              eventId: inspectedEvent.id,
                              stackTrace: fullPayload || inspectedEvent.stackTrace || "",
                              version: inspectedEvent.version || undefined,
                            }),
                          });
                          const data = await res.json();
                          if (res.ok) setSymbolicatedResult(data);
                        } finally {
                          setSymbolicating(false);
                        }
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/40 text-[11px] font-semibold text-cyan-200 transition disabled:opacity-40"
                    >
                      {symbolicating ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Code2 className="w-3 h-3" />
                      )}
                      <span>
                        {symbolicating
                          ? "Decoding..."
                          : symbolicatedResult
                          ? `Symbolicated (${symbolicatedResult.symbolicatedCount})`
                          : "Symbolicate Trace"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const raw = fullPayload ?? inspectedEvent.stackTrace ?? "";
                        if (raw && navigator.clipboard) {
                          navigator.clipboard.writeText(raw);
                          setCopiedStack(true);
                          setTimeout(() => setCopiedStack(false), 1600);
                        }
                      }}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 transition"
                    >
                      {copiedStack ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedStack ? "Copied" : "Copy Trace"}</span>
                    </button>
                    {downloadUrl && (
                      <a
                        href={downloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 text-[11px] text-purple-300 hover:text-purple-200 transition"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download Raw R2 Log</span>
                      </a>
                    )}
                  </div>
                </div>

                {symbolicatedResult && (
                  <div className="mb-3 p-3 rounded-xl bg-cyan-950/20 border border-cyan-800/50 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-cyan-300">
                        Source Map / DWARF Symbolication ({symbolicatedResult.symbolicatedCount}/
                        {symbolicatedResult.totalFrames} frames decoded)
                      </span>
                      {symbolicatedResult.matchedMaps.length > 0 && (
                        <span className="font-mono text-zinc-400">
                          Maps: {symbolicatedResult.matchedMaps.join(", ")}
                        </span>
                      )}
                    </div>
                    {symbolicatedResult.message && symbolicatedResult.symbolicatedCount === 0 && (
                      <p className="text-[11px] text-amber-300 font-mono">{symbolicatedResult.message}</p>
                    )}
                    {symbolicatedResult.frames.some((f) => f.symbolicated) && (
                      <div className="space-y-2 max-h-56 overflow-y-auto">
                        {symbolicatedResult.frames.map((frame, i) =>
                          frame.symbolicated ? (
                            <div key={i} className="rounded-lg bg-zinc-950 border border-cyan-900/50 p-2 font-mono text-[11px]">
                              <div className="text-cyan-200 font-semibold">
                                at {frame.functionName || "<anonymous>"} ({frame.originalFile}:{frame.originalLine}:{frame.originalColumn || 1})
                              </div>
                              <div className="text-[10px] text-zinc-400 truncate mb-1">
                                Minified: {frame.raw}
                              </div>
                              {frame.codeContext && frame.codeContext.length > 0 && (
                                <div className="mt-1 rounded bg-zinc-900/90 border border-zinc-800 p-1.5 space-y-0.5 overflow-x-auto">
                                  {frame.codeContext.map((ctx) => (
                                    <div
                                      key={ctx.lineNumber}
                                      className={`flex gap-2 px-1.5 rounded ${
                                        ctx.isTarget ? "bg-red-500/20 text-red-200 font-semibold" : "text-zinc-400"
                                      }`}
                                    >
                                      <span className="w-7 text-right select-none text-zinc-400">{ctx.lineNumber}</span>
                                      <span className="whitespace-pre">{ctx.code}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          ) : null
                        )}
                      </div>
                    )}
                  </div>
                )}

                {loadingR2 ? (
                  <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center gap-2 text-xs text-zinc-400">
                    <Loader2 className="w-4 h-4 animate-spin text-purple-400" />
                    <span>Fetching full payload from Cloudflare R2...</span>
                  </div>
                ) : (() => {
                  const lines = (fullPayload ?? inspectedEvent.stackTrace ?? "No stack trace captured.").split("\n");
                  const isFrameworkLine = (line: string) =>
                    line.includes("node_modules") ||
                    line.includes("internal/") ||
                    line.includes("(node:") ||
                    line.includes("webpack-internal");
                  const hiddenCount = lines.filter((l, i) => i > 0 && isFrameworkLine(l)).length;
                  const visibleLines = lines.map((line, idx) => ({ line, idx })).filter(
                    ({ line, idx }) => idx === 0 || showFrameworkFrames || !isFrameworkLine(line)
                  );
                  return (
                    <div className="space-y-1.5">
                      {hiddenCount > 0 && (
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-zinc-400">
                            Showing app frames ({lines.length - hiddenCount} in-app / {hiddenCount} framework)
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowFrameworkFrames((v) => !v)}
                            className="text-cyan-400 hover:text-cyan-300 font-mono underline"
                          >
                            {showFrameworkFrames
                              ? `Hide ${hiddenCount} framework frames`
                              : `Show ${hiddenCount} framework frames`}
                          </button>
                        </div>
                      )}
                      <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-[11px] overflow-x-auto max-h-60 space-y-1">
                        {visibleLines.map(({ line, idx }) => {
                          const isAppFrame =
                            !isFrameworkLine(line) &&
                            (line.includes("src/") || line.includes("app/") || /\.(ts|tsx|js|rs|go|py):\d+/.test(line));
                          return (
                            <div
                              key={idx}
                              className={`px-2 py-0.5 rounded ${
                                idx === 0
                                  ? "text-red-300 font-semibold"
                                  : isAppFrame
                                  ? "bg-indigo-950/50 text-indigo-200 border-l-2 border-indigo-400"
                                  : "text-zinc-400"
                              } whitespace-pre-wrap break-words`}
                            >
                              {line}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {attachmentSignedUrl && (
                <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-300 font-medium flex items-center gap-1.5">
                      <Paperclip className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Attached Diagnostics / Screenshot</span>
                    </span>
                    <a
                      href={attachmentSignedUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-cyan-400 hover:text-cyan-300 underline text-[11px]"
                    >
                      Open Presigned URL
                    </a>
                  </div>
                  {/\.(png|jpe?g|gif|webp)(\?|$)/i.test(inspectedEvent.attachmentUrl || "") && (
                    <img
                      src={attachmentSignedUrl}
                      alt="Crash report attachment"
                      className="max-h-48 rounded-lg border border-zinc-800 object-contain"
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
