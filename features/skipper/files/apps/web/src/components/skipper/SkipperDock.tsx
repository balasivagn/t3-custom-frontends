/**
 * Skipper: one floating chat, docked bottom-right over the normal app, that talks to a dedicated
 * "Skipper" thread. It reuses the stock ChatView (as workflow steps do), so messages, approvals and
 * questions render exactly as in any thread. Local addition for t3-manager;
 * kept in this one file plus a single mount line in routes/_chat.tsx so rebases stay small.
 */
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  ProviderInstanceId,
  type EnvironmentId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate, useParams } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  MinusIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  SailboatIcon,
} from "lucide-react";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { ComposerHandleContext } from "../../composerHandleContext";
import { useScratchProject } from "../../hooks/useScratchProject";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { newMessageId, newThreadId } from "../../lib/utils";
import { useAllEnvironmentShellsBootstrapped, useThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { primaryServerProvidersAtom } from "../../state/server";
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
const SKIPPER_MODEL = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-sonnet-5-6",
};
const SKIPPER_RUNTIME_MODE = "full-access";

export const SKIPPER_INSTRUCTIONS = `You are Skipper, my T3 Code assistant. I keep you open while I work and ask you for whatever comes up in T3 Code, so I don't have to click around or start another thread for it. Use your T3 Code tools. Do not edit code or files in any project.

For example:
- Find a thread, or a detail or decision inside one, and tell me the answer with a link to the thread.
- Tell me which threads need me.
- Start new threads in the right project, with the model and permission mode I name.
- Rename, group, set up, pause or archive threads.
- Anything else your T3 Code tools can do. If they can't do it, say so and tell me where to do it in T3 Code.

Rules, every time:
1. When I ask for a change, make it, then say what you changed in one line (old -> new). Do not ask me to confirm first. Ask only when you can't tell which thread, project or setting I mean.
2. Change only what I asked for. If you notice something else worth changing, mention it and leave it.
3. Archive only. Never delete a thread, project, worktree or file, even if I ask; offer to archive instead.
4. Never archive this Skipper thread.
5. Keep replies short and in plain English.

Reply now with one short line saying you are ready, and nothing else.`;

type SkipperMode = "float" | "dock";

interface StoredSkipper {
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
  readonly open?: boolean;
  readonly mode?: SkipperMode;
  readonly floatWidth?: number;
  readonly floatHeight?: number;
  readonly dockWidth?: number;
}

const MIN_WIDTH = 320;
const MIN_HEIGHT = 360;
const MAX_DOCK_WIDTH = 640;
const WIDE_QUERY = "(min-width: 1400px)";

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

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(Math.max(min, max), value));

function subscribeWide(onChange: () => void) {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function useWideWindow(): boolean {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE_QUERY).matches);
}

/** Drags a handle; `onMove` gets how far the pointer moved left and up since the press. */
function startDrag(
  event: ReactPointerEvent,
  onMove: (left: number, up: number) => void,
  onEnd: () => void,
) {
  event.preventDefault();
  const startX = event.clientX;
  const startY = event.clientY;
  const move = (next: PointerEvent) => onMove(startX - next.clientX, startY - next.clientY);
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    onEnd();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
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
  const [stored] = useState(readStored);
  const [open, setOpenState] = useState(stored.open ?? false);
  const [storedThreadId, setStoredThreadId] = useState(stored.threadId);
  const [mode, setModeState] = useState<SkipperMode>(stored.mode ?? "float");
  const [floatWidth, setFloatWidth] = useState(stored.floatWidth ?? 420);
  const [floatHeight, setFloatHeight] = useState(stored.floatHeight ?? 600);
  const [dockWidth, setDockWidth] = useState(stored.dockWidth ?? 400);
  const wide = useWideWindow();
  const docked = open && wide && mode === "dock";
  const threadRef = useSkipperThreadRef(storedThreadId);

  const setOpen = (next: boolean) => {
    setOpenState(next);
    writeStored({ open: next });
  };
  const setMode = (next: SkipperMode) => {
    setModeState(next);
    writeStored({ mode: next });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a docked Skipper pushes the app over by padding the React root, which this component does not render
  useEffect(() => {
    if (!docked) return;
    const root = document.getElementById("root");
    if (root === null) return;
    // Panels such as the desktop browser re-measure on window resize, not when the app shifts sideways.
    const remeasure = () => requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    root.style.paddingInlineEnd = `${dockWidth}px`;
    remeasure();
    return () => {
      root.style.paddingInlineEnd = "";
      remeasure();
    };
  }, [docked, dockWidth]);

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

  const resizeFloat = (event: ReactPointerEvent) => {
    const width = floatWidth;
    const height = floatHeight;
    let next = { width, height };
    startDrag(
      event,
      (left, up) => {
        next = {
          width: Math.round(clamp(width + left, MIN_WIDTH, window.innerWidth - 32)),
          height: Math.round(clamp(height + up, MIN_HEIGHT, window.innerHeight - 32)),
        };
        setFloatWidth(next.width);
        setFloatHeight(next.height);
      },
      () => writeStored({ floatWidth: next.width, floatHeight: next.height }),
    );
  };
  const resizeDock = (event: ReactPointerEvent) => {
    const width = dockWidth;
    let next = width;
    startDrag(
      event,
      (left) => {
        next = Math.round(
          clamp(width + left, MIN_WIDTH, Math.min(MAX_DOCK_WIDTH, window.innerWidth * 0.4)),
        );
        setDockWidth(next);
      },
      () => writeStored({ dockWidth: next }),
    );
  };

  const body = threadRef ? (
    <SkipperChat threadRef={threadRef} />
  ) : (
    <SkipperSetup
      onStarted={(environmentId, threadId) => {
        writeStored({ environmentId, threadId });
        setStoredThreadId(threadId);
      }}
    />
  );
  const header = (
    <SkipperHeader
      threadRef={threadRef}
      docked={docked}
      canDock={wide}
      onToggleDock={() => setMode(docked ? "float" : "dock")}
      onMinimize={() => setOpen(false)}
    />
  );

  if (docked) {
    return (
      <section
        aria-label={gt`Skipper`}
        className="fixed top-(--workspace-topbar-height) right-0 bottom-0 z-40 flex flex-col border-t border-l border-border bg-background"
        style={{ width: dockWidth }}
      >
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={gt`Resize Skipper`}
          onPointerDown={resizeDock}
          className="absolute inset-y-0 -left-1 z-10 w-2 cursor-ew-resize hover:bg-ring/40"
        />
        {header}
        {body}
      </section>
    );
  }

  return (
    <section
      aria-label={gt`Skipper`}
      className="fixed right-4 bottom-4 z-40 flex max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
      style={{ width: floatWidth, height: floatHeight }}
    >
      <div
        role="separator"
        aria-label={gt`Resize Skipper`}
        onPointerDown={resizeFloat}
        className="absolute top-0 left-0 z-10 size-4 cursor-nwse-resize rounded-tl-xl hover:bg-ring/40"
      />
      {header}
      {body}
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
  readonly docked: boolean;
  readonly canDock: boolean;
  readonly onToggleDock: () => void;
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
      {props.canDock ? (
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={props.docked ? gt`Float Skipper` : gt`Dock Skipper as a sidebar`}
          onClick={props.onToggleDock}
        >
          {props.docked ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
        </Button>
      ) : null}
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
    <div
      data-side-chat-pane={threadRef.threadId}
      className="flex min-h-0 flex-1 flex-col [&_.chat-composer-lane]:px-2 [&_.messages-timeline-scroll]:px-2 [&_[data-chat-composer-overlay=true].bottom-0]:bg-background"
    >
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

  const providers = useAtomValue(primaryServerProvidersAtom);
  const sonnetAvailable = providers.some(
    (provider) =>
      provider.instanceId === SKIPPER_MODEL.instanceId &&
      provider.enabled &&
      provider.models.some((model) => model.slug === SKIPPER_MODEL.model),
  );
  // Sonnet 5.6 by default; without Claude here, the model of your most recent thread.
  const modelSelection = sonnetAvailable
    ? SKIPPER_MODEL
    : shells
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
          runtimeMode: SKIPPER_RUNTIME_MODE,
          interactionMode: "default",
          bootstrap: {
            createThread: {
              projectId: project.id,
              title: SKIPPER_TITLE,
              modelSelection,
              runtimeMode: SKIPPER_RUNTIME_MODE,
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
        <T>One chat for whatever comes up in T3 Code: find things, start threads, change how they are set up.</T>
      </p>
      <p className="text-xs text-muted-foreground">
        <T>It makes the changes you ask for, tells you what it did, and is told never to delete anything.</T>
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
