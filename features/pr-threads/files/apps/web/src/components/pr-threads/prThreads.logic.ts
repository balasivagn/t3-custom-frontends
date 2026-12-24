import {
  legacyThreadPullRequestKey,
  isThreadPullRequestDismissed,
  threadPullRequestKeyOf,
  threadPullRequestsOf,
  visibleThreadPullRequests,
} from "@t3tools/client-runtime/thread-pull-requests";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isListedThreadLineage } from "@t3tools/contracts";
import { msg } from "gt-react";

import { resolveThreadStatusPill } from "../Sidebar.logic";

const shellKey = (environmentId: string, threadId: string) => `${environmentId}:${threadId}`;

function pullRequestKeysOf(shell: EnvironmentThreadShell): ReadonlyArray<string> {
  const links = threadPullRequestsOf(shell);
  const keys = visibleThreadPullRequests(links).map((link) => threadPullRequestKeyOf(link));
  const branch = shell.branchPullRequest;
  return branch && !isThreadPullRequestDismissed(links, branch.url)
    ? [...keys, threadPullRequestKeyOf(legacyThreadPullRequestKey(branch))]
    : keys;
}

/** The thread a person would open: a helper's nearest listed parent, or itself if none is loaded. */
function listedThread(
  shell: EnvironmentThreadShell,
  byKey: ReadonlyMap<string, EnvironmentThreadShell>,
): EnvironmentThreadShell {
  const seen = new Set<string>();
  let current = shell;
  while (!isListedThreadLineage(current.lineage) && !seen.has(current.id)) {
    seen.add(current.id);
    const parentId = current.lineage.parentThreadId;
    const parent =
      parentId === null ? undefined : byKey.get(shellKey(shell.environmentId, parentId));
    if (parent === undefined) return shell;
    current = parent;
  }
  return current;
}

/** Threads for each pull request, across every connected machine, the likeliest one first. */
export function threadsByPullRequest(
  shells: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyMap<string, ReadonlyArray<EnvironmentThreadShell>> {
  const byKey = new Map(shells.map((shell) => [shellKey(shell.environmentId, shell.id), shell]));
  const found = new Map<string, Map<string, EnvironmentThreadShell>>();
  for (const shell of shells) {
    const keys = pullRequestKeysOf(shell);
    if (keys.length === 0) continue;
    const thread = listedThread(shell, byKey);
    // A thread moved to another machine leaves a read-only copy behind; the live one is listed there.
    if (thread.archivedAt !== null || thread.handoff?.state === "departed") continue;
    for (const key of keys) {
      const threads = found.get(key) ?? new Map<string, EnvironmentThreadShell>();
      threads.set(shellKey(thread.environmentId, thread.id), thread);
      found.set(key, threads);
    }
  }
  return new Map(
    [...found].map(([key, threads]) => [key, [...threads.values()].toSorted(compareThreads)]),
  );
}

const needsUser = (thread: EnvironmentThreadShell) =>
  thread.hasPendingApprovals || thread.hasPendingUserInput || thread.pendingSubagentRequest != null;

function compareThreads(left: EnvironmentThreadShell, right: EnvironmentThreadShell): number {
  return (
    Number(needsUser(right)) - Number(needsUser(left)) ||
    Number(left.settledOverride === "settled") - Number(right.settledOverride === "settled") ||
    right.updatedAt.localeCompare(left.updatedAt)
  );
}

const MUTED = { colorClass: "text-muted-foreground", dotClass: "bg-muted-foreground/50" };
const YOUR_TURN = {
  colorClass: "text-emerald-600 dark:text-emerald-300/90",
  dotClass: "bg-emerald-500 dark:bg-emerald-300/90",
};

/**
 * What the thread is doing, in the sidebar's words while it is busy or asking. A finished run says
 * whose turn it is, because agents often leave their question in the reply, where no state shows it.
 */
export function pullRequestThreadStatus(thread: EnvironmentThreadShell, now: string) {
  const pill = resolveThreadStatusPill({ thread });
  if (pill !== null && pill.label !== msg("Completed")) return pill;
  if (effectiveSnoozed(thread, { now })) return { ...MUTED, label: msg("Snoozed") };
  if (thread.settledOverride === "settled") return { ...MUTED, label: msg("Settled") };
  const run = thread.latestRun;
  if (run === null) return { ...MUTED, label: msg("Not started") };
  if (run.status === "interrupted" || run.status === "cancelled") {
    return { ...MUTED, label: msg("Stopped") };
  }
  if (run.status === "failed") return { ...MUTED, label: msg("Failed") };
  return { ...YOUR_TURN, label: msg("Finished, your turn") };
}
