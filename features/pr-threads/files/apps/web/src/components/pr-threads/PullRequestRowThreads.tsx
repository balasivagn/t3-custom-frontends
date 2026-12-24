/**
 * The threads behind a pull request, on its row in the Pull requests list: which one, what it is
 * doing, and one click to open it. Local addition from t3-custom-frontends, mounted by one line in
 * PullRequestListGroups.tsx.
 */
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadPullRequestKeyOf } from "@t3tools/client-runtime/thread-pull-requests";
import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { T, Var, useGT, useMessages } from "gt-react";
import { MessageSquareIcon } from "lucide-react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { useAllEnvironmentShellsBootstrapped } from "~/state/entities";
import { environmentThreadShells } from "~/state/threads";
import { buildThreadRouteParams } from "~/threadRoutes";

import type { EnvironmentPullRequestEntry } from "../pullRequest/pullRequestList.logic";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { pullRequestThreadStatus, threadsByPullRequest } from "./prThreads.logic";

// One index for the whole list, so rows look their threads up instead of each scanning them all.
const threadsByPullRequestAtom = Atom.make((get) =>
  threadsByPullRequest(get(environmentThreadShells.quietThreadShellsAtom)),
);
const NO_THREADS: ReadonlyArray<EnvironmentThreadShell> = [];

type EnvironmentLabels = ReadonlyMap<EnvironmentId, string> | null;

export function PullRequestRowThreads({
  entry,
  environmentLabels,
}: {
  entry: EnvironmentPullRequestEntry;
  environmentLabels: EnvironmentLabels;
}) {
  const threads =
    useAtomValue(threadsByPullRequestAtom).get(threadPullRequestKeyOf(entry)) ?? NO_THREADS;
  const loaded = useAllEnvironmentShellsBootstrapped();
  const navigate = useNavigate();
  const open = (thread: EnvironmentThreadShell) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  const [first, ...others] = threads;

  if (first === undefined) {
    // Settled threads past the first page and archived ones are not loaded, so claim no more.
    return loaded ? (
      <p className="flex items-center gap-1.5 pr-3 pb-2.5 pl-9 text-2xs text-muted-foreground/70">
        <MessageSquareIcon aria-hidden className="size-3 shrink-0" />
        <T>No active thread</T>
      </p>
    ) : null;
  }
  return (
    <div className="flex -mt-1 min-w-0 items-center gap-1 pr-3 pb-2 pl-7">
      <Button size="xs" variant="ghost" className="min-w-0 shrink" onClick={() => open(first)}>
        <ThreadLabel
          thread={first}
          environmentLabel={otherMachine(first, entry, environmentLabels)}
        />
      </Button>
      {others.length > 0 ? (
        <OtherThreads
          threads={others}
          entry={entry}
          environmentLabels={environmentLabels}
          onOpen={open}
        />
      ) : null}
    </div>
  );
}

function OtherThreads({
  threads,
  entry,
  environmentLabels,
  onOpen,
}: {
  threads: ReadonlyArray<EnvironmentThreadShell>;
  entry: EnvironmentPullRequestEntry;
  environmentLabels: EnvironmentLabels;
  onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const count = threads.length;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="xs"
            variant="ghost-muted"
            className="shrink-0"
            aria-label={gt`Show ${{ count }} more threads for this pull request`}
          />
        }
      >
        <T>
          +<Var name="count">{count}</Var> more
        </T>
      </MenuTrigger>
      <MenuPopup align="start" className="max-w-md">
        {threads.map((thread) => (
          <MenuItem key={`${thread.environmentId}:${thread.id}`} onClick={() => onOpen(thread)}>
            <ThreadLabel
              thread={thread}
              environmentLabel={otherMachine(thread, entry, environmentLabels)}
            />
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function ThreadLabel({
  thread,
  environmentLabel,
}: {
  thread: EnvironmentThreadShell;
  environmentLabel: string | undefined;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const status = pullRequestThreadStatus(thread, useNowMinute());
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-2xs">
      <MessageSquareIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate">{thread.title || gt`Untitled thread`}</span>
      {environmentLabel ? (
        <span className="max-w-32 shrink-0 truncate text-muted-foreground">{environmentLabel}</span>
      ) : null}
      <span className={cn("flex shrink-0 items-center gap-1", status.colorClass)}>
        <span aria-hidden className={cn("size-1.5 rounded-full", status.dotClass)} />
        {resolve(status.label)}
      </span>
    </span>
  );
}

/** The thread's machine, when it is not the one this row was read from. */
function otherMachine(
  thread: EnvironmentThreadShell,
  entry: EnvironmentPullRequestEntry,
  labels: EnvironmentLabels,
): string | undefined {
  return thread.environmentId === entry.environmentId
    ? undefined
    : labels?.get(thread.environmentId);
}
