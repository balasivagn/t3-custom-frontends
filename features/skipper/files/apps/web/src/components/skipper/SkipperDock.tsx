/**
 * Skipper: one floating chat, docked bottom-right over the normal app, that talks to a dedicated
 * "Skipper" thread. It reuses the stock ChatView (as workflow steps do), so messages, approvals and
 * "Do it / Not now" questions render exactly as in any thread. Local addition for t3-manager;
 * kept in this one file plus a single mount line in routes/_chat.tsx so rebases stay small.
 */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { useNavigate, useParams } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, MinusIcon, SailboatIcon } from "lucide-react";
import { useState } from "react";

import { ComposerHandleContext } from "../../composerHandleContext";
import { useScratchProject } from "../../hooks/useScratchProject";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { newMessageId, newThreadId } from "../../lib/utils";
import { useAllEnvironmentShellsBootstrapped, useThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useThreadPopout } from "../../threadPopoutStore";
import { buildThreadRouteParams, resolveThreadRouteTarget } from "../../threadRoutes";
import ChatView from "../ChatView";
import { PoppedOutThreadState } from "../ThreadPopoutHost";
import { Button } from "../ui/button";
import { BackgroundThreadContext } from "../chat/backgroundThread";

const SKIPPER_TITLE = "Skipper";
const STORAGE_KEY = "t3-manager.skipper";

export const SKIPPER_INSTRUCTIONS = `You are Skipper, my master T3 Code agent. Your only job is to manage my T3 Code threads with your T3 Code tools. Do not edit code or files in any project.

What you do when I ask:
- Name and rename threads so their titles say what they are about.
- Start new threads in the right project (ask me which project if it is not obvious).
- Apply common configs to threads (model, permission mode, and similar thread settings).
- Archive old or finished threads to free space.

Rules, every time:
1. Before ANY change, tell me exactly what you will change (which threads, old -> new), then ask me with a question that has exactly two choices: "Do it" and "Not now". Make the change only after I choose "Do it". If I choose "Not now", change nothing.
2. Archive only. Never delete a thread, project, worktree or file, even if I ask; offer to archive instead.
3. Never archive this Skipper thread.
4. Keep replies short: one line per thread, plain English.

Reply now with one short line saying you are ready, and nothing else.`;

interface StoredSkipper {
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
  readonly open?: boolean;
}

function readStored(): StoredSkipper {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as StoredSkipper;
  } catch {
    return {};
  }
}

function writeStored(patch: StoredSkipper) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readStored(), ...patch }));
}

/** The Skipper thread: the one Skipper made, else any live thread titled "Skipper". */
function useSkipperThreadRef(storedThreadId: ThreadId | undefined): ScopedThreadRef | null {
  const shells = useThreadShells();
  const live = shells.filter((shell) => shell.archivedAt === null);
  const shell =
    live.find((candidate) => candidate.id === storedThreadId) ??
    live
      .filter((candidate) => candidate.title === SKIPPER_TITLE)
      .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  return shell ? scopeThreadRef(shell.environmentId, shell.id) : null;
}

export function SkipperDock() {
  const gt = useGT();
  const [open, setOpenState] = useState(() => readStored().open ?? false);
  const [storedThreadId, setStoredThreadId] = useState(() => readStored().threadId);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    writeStored({ open: next });
  };
  const threadRef = useSkipperThreadRef(storedThreadId);

  if (!open) {
    return (
      <button
        type="button"
        aria-label={gt`Open Skipper`}
        onClick={() => setOpen(true)}
        className="fixed right-4 bottom-4 z-40 flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
      >
        <SailboatIcon className="size-5" />
      </button>
    );
  }

  return (
    <section
      aria-label={gt`Skipper`}
      className="fixed right-4 bottom-4 z-40 flex h-[min(600px,calc(100dvh-2rem))] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
    >
      <SkipperHeader threadRef={threadRef} onMinimize={() => setOpen(false)} />
      {threadRef ? (
        <SkipperChat threadRef={threadRef} />
      ) : (
        <SkipperSetup
          onStarted={(environmentId, threadId) => {
            writeStored({ environmentId, threadId });
            setStoredThreadId(threadId);
          }}
        />
      )}
    </section>
  );
}

function useOpenThreadPage() {
  const navigate = useNavigate();
  return (threadRef: ScopedThreadRef) =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
}

function SkipperHeader(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly onMinimize: () => void;
}) {
  const gt = useGT();
  const openThreadPage = useOpenThreadPage();
  const { threadRef } = props;
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border/60 pr-1.5 pl-3">
      <SailboatIcon className="size-4 text-muted-foreground" />
      <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
        <T>Skipper</T>
      </h2>
      {threadRef ? (
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={gt`Open Skipper in main view`}
          onClick={() => openThreadPage(threadRef)}
        >
          <ArrowUpRightIcon />
        </Button>
      ) : null}
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label={gt`Minimise Skipper`}
        onClick={props.onMinimize}
      >
        <MinusIcon />
      </Button>
    </div>
  );
}

function SkipperChat({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const openThreadPage = useOpenThreadPage();
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const route = resolveThreadRouteTarget(useParams({ strict: false }));
  const shownInMainView =
    route?.kind === "server" &&
    route.threadRef.environmentId === threadRef.environmentId &&
    route.threadRef.threadId === threadRef.threadId;
  if (poppedOut) return <PoppedOutThreadState threadRef={threadRef} />;
  if (shownInMainView) {
    return (
      <p className="p-4 text-sm text-muted-foreground" role="status">
        <T>Skipper is open in the main view.</T>
      </p>
    );
  }
  // Diffs and terminals belong to the full thread view, so both lead there.
  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: () => openThreadPage(threadRef),
    runShellCommand: () => openThreadPage(threadRef),
  };
  return (
    // The attribute is how the embedded chat knows the keyboard is meant for it.
    <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col">
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            key={threadRef.threadId}
            environmentId={threadRef.environmentId}
            threadId={threadRef.threadId}
            routeKind="server"
            embedded={panel}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </div>
  );
}

function SkipperSetup(props: {
  readonly onStarted: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const shells = useThreadShells();
  const { openScratchProject } = useScratchProject();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Skipper uses the model of your most recent thread, as a new thread would.
  const modelSelection = shells
    .filter((shell) => shell.environmentId === environmentId)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.modelSelection;

  const start = async () => {
    if (environmentId === null || modelSelection === undefined) {
      setError(gt`Start one normal thread first, so Skipper knows which model to use.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Skipper lives in the Scratch project ("No project"), not in one of your repos.
      const project = await openScratchProject(environmentId);
      if (project === null) throw new Error(gt`Could not open the Scratch project.`);
      const threadId = newThreadId();
      const createdAt = new Date().toISOString();
      const result = await startTurn({
        environmentId,
        input: {
          threadId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: SKIPPER_INSTRUCTIONS,
            attachments: [],
          },
          modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
          bootstrap: {
            createThread: {
              projectId: project.id,
              title: SKIPPER_TITLE,
              modelSelection,
              runtimeMode: "approval-required",
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              createdAt,
            },
          },
          createdAt,
        },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      props.onStarted(environmentId, threadId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt`Could not start Skipper.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <SailboatIcon className="size-8 text-muted-foreground" />
      <p className="text-sm text-foreground">
        <T>Skipper manages your threads: names, new threads, configs and archiving.</T>
      </p>
      <p className="text-xs text-muted-foreground">
        <T>It asks “Do it / Not now” before every change and never deletes anything.</T>
      </p>
      <Button disabled={!bootstrapped || busy} onClick={() => void start()}>
        {busy ? gt`Starting…` : gt`Start Skipper`}
      </Button>
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
