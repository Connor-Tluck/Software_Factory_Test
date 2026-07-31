"use client";

/**
 * The small set of primitives the whole app is built from. Radii, motion, and
 * color all come from the tokens in `globals.css`.
 *
 * Two rules hold this together. Controls sit on a fixed height grid (28px and
 * 32px) so a toolbar of mixed buttons, badges, and inputs lines up without
 * anyone nudging padding. And color is spent, not sprinkled: state gets a tint
 * or text color, never a tint *and* a border *and* a bold weight all at once.
 */

import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import type { TaskStatus } from "@swf/contracts";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  // The primary action is the highest-contrast thing on the page rather than
  // the most colorful one, which reads as more emphatic than any colored fill.
  primary: "bg-accent text-accent-fg hover:bg-accent-hover",
  secondary: "bg-surface text-fg border border-line hover:bg-raised hover:border-line-strong",
  ghost: "text-fg-muted hover:bg-raised hover:text-fg",
  danger: "text-danger-text border border-transparent hover:bg-danger-bg hover:border-danger-border",
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: "h-7 gap-1.5 px-2 text-[13px]",
  md: "h-8 gap-2 px-3 text-sm",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <button
      {...props}
      className={clsx(
        "inline-flex shrink-0 items-center justify-center rounded-md font-medium whitespace-nowrap",
        "disabled:pointer-events-none disabled:opacity-40",
        BUTTON_SIZES[size],
        BUTTON_VARIANTS[variant],
        className,
      )}
    />
  );
}

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={clsx("rounded-lg border border-line bg-surface", className)} />;
}

/* Reading it costs a sentence, so it has to arrive fast enough to be worth
 * pausing for and not so fast that crossing a toolbar sets off a flipbook. */
const TOOLTIP_DELAY_MS = 300;
const TOOLTIP_GAP = 6;
const VIEWPORT_MARGIN = 8;

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * A hover and focus explanation for a control whose label cannot carry it.
 *
 * The native `title` attribute would be less code, but it waits about a second,
 * cannot be reached by keyboard, and renders in the OS's font — which is the
 * one thing on screen that will never match the rest of the app. This portals
 * to the body so a row with `overflow-hidden` cannot clip it, and flips below
 * the trigger when there is no room above.
 */
export function Tooltip({
  content,
  children,
  className,
}: {
  content?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  const id = useId();

  const hide = useCallback(() => {
    clearTimeout(timer.current);
    setOpen(false);
    setPosition(undefined);
  }, []);

  const show = useCallback((immediate: boolean) => {
    clearTimeout(timer.current);
    if (immediate) setOpen(true);
    else timer.current = setTimeout(() => setOpen(true), TOOLTIP_DELAY_MS);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  // Anything that moves the trigger out from under the bubble dismisses it
  // rather than chasing it, since a tooltip is never the subject of the scroll.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") hide();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [open, hide]);

  // Measure once the bubble is in the DOM: flipping and clamping both need its
  // real size, so the first paint is deliberately transparent.
  useIsomorphicLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current?.getBoundingClientRect();
    const bubble = bubbleRef.current?.getBoundingClientRect();
    if (!trigger || !bubble) return;
    const fitsAbove = trigger.top - bubble.height - TOOLTIP_GAP >= VIEWPORT_MARGIN;
    setPosition({
      top: fitsAbove ? trigger.top - bubble.height - TOOLTIP_GAP : trigger.bottom + TOOLTIP_GAP,
      left: Math.min(
        Math.max(trigger.left + trigger.width / 2 - bubble.width / 2, VIEWPORT_MARGIN),
        Math.max(VIEWPORT_MARGIN, window.innerWidth - bubble.width - VIEWPORT_MARGIN),
      ),
    });
  }, [open]);

  if (!content) return <>{children}</>;

  return (
    <span
      ref={triggerRef}
      // `describedby` rather than `labelledby`: the control keeps its own name
      // and the tooltip is the supporting sentence, which is what a screen
      // reader should read second.
      aria-describedby={open ? id : undefined}
      // No `min-w-0`: the wrapper has to be as unshrinkable as the control it
      // replaced in the flex row, or adding a tooltip clips the label.
      className={clsx("inline-flex", className)}
      onPointerEnter={(event) => {
        // Touch fires enter on tap, and a bubble that appears under the finger
        // at the same moment the button activates is just noise.
        if (event.pointerType !== "touch") show(false);
      }}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={() => show(true)}
      onBlur={hide}
    >
      {children}
      {open
        ? createPortal(
            <div
              ref={bubbleRef}
              id={id}
              role="tooltip"
              className={clsx(
                "pointer-events-none fixed z-[60] max-w-64 rounded-md border border-line bg-surface",
                "px-2.5 py-1.5 text-[12px] leading-relaxed text-fg-muted shadow-overlay",
                position ? "opacity-100" : "opacity-0",
              )}
              style={{ top: position?.top ?? 0, left: position?.left ?? 0 }}
            >
              {content}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx("eyebrow", className)}>{children}</div>;
}

type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

/**
 * A quiet label. The default carries no color at all, because a screen where
 * every badge is a different bright pill tells you nothing about what matters.
 * `mono` is for values you'd copy — branch names, keys, SHAs — not for prose.
 */
export function Badge({
  children,
  tone = "neutral",
  mono = false,
  className,
}: {
  children: ReactNode;
  tone?: Tone;
  mono?: boolean;
  className?: string;
}) {
  const tones: Record<Tone, string> = {
    neutral: "bg-raised text-fg-muted",
    accent: "bg-accent-bg text-accent-text",
    success: "bg-success-bg text-success-text",
    warning: "bg-warning-bg text-warning-text",
    danger: "bg-danger-bg text-danger-text",
  };
  return (
    <span
      className={clsx(
        "inline-flex h-5 items-center gap-1.5 rounded px-1.5 text-[11px] leading-none whitespace-nowrap",
        mono ? "font-mono" : "font-medium",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * Motion is reserved for the one state that is waiting on a person. A running
 * task is working as intended and doesn't need to wave at you; an approval gate
 * is holding the line until someone looks at it.
 */
const STATUS_STYLES: Record<TaskStatus, { label: string; hint: string; dot: string; text: string }> = {
  idle: {
    label: "idle",
    hint: "Created but not running. Open it to start the agent or send a follow-up.",
    dot: "bg-fg-subtle",
    text: "text-fg-muted",
  },
  running: {
    label: "running",
    hint: "An agent is working on this right now. Its output is streaming into the task.",
    dot: "bg-fg",
    text: "text-fg",
  },
  awaiting_approval: {
    label: "needs approval",
    hint: "An approval gate is open. The run is paused until someone approves or rejects the step.",
    dot: "bg-warning animate-pulse",
    text: "text-warning-text",
  },
  completed: {
    label: "done",
    hint: "The run finished. Review the diff and ship it when you are ready.",
    dot: "bg-success",
    text: "text-fg-muted",
  },
  failed: {
    label: "failed",
    hint: "The run ended with an error. Open the task to read the log and retry.",
    dot: "bg-danger",
    text: "text-fg-muted",
  },
  stopped: {
    label: "stopped",
    hint: "Someone stopped this run before it finished. Any work it had already done is still there.",
    dot: "bg-fg-subtle",
    text: "text-fg-muted",
  },
};

export function StatusDot({ status, className }: { status: TaskStatus; className?: string }) {
  return <span className={clsx("size-1.5 shrink-0 rounded-full", STATUS_STYLES[status].dot, className)} />;
}

/**
 * Status is a dot and a lowercase word, not a chip. The dot is the only place
 * color appears in a row, so a wall of tasks resolves to a column of green and
 * red points you can read at a glance; the word is there for when you can't
 * tell green from amber.
 */
export function StatusBadge({ status }: { status: TaskStatus }) {
  const style = STATUS_STYLES[status];
  return (
    <Tooltip content={style.hint}>
      <span className={clsx("inline-flex items-center gap-2 font-mono text-[11px] whitespace-nowrap", style.text)}>
        <span className={clsx("size-1.5 shrink-0 rounded-full", style.dot)} />
        {style.label}
      </span>
    </Tooltip>
  );
}

export function statusLabel(status: TaskStatus): string {
  return STATUS_STYLES[status].label;
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      className={clsx(
        "inline-block size-3.5 shrink-0 animate-spin rounded-full border-2 border-line-strong border-t-accent-text",
        className,
      )}
    />
  );
}

export function EmptyState({
  title,
  children,
  icon,
}: {
  title: string;
  children?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-line bg-surface px-8 py-14 text-center">
      {icon ? (
        <div className="flex size-9 items-center justify-center rounded-lg bg-raised text-fg-subtle">{icon}</div>
      ) : null}
      <h3 className="font-display text-base font-semibold">{title}</h3>
      {children ? <div className="max-w-sm text-[13px] leading-relaxed text-fg-muted">{children}</div> : null}
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: ReactNode;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium text-fg">{label}</span>
      {children}
      {hint ? <span className="text-xs leading-relaxed text-fg-subtle">{hint}</span> : null}
    </label>
  );
}

/**
 * Inputs are outlined rather than filled: at these contrast levels a filled
 * field and an empty panel look the same, and the hairline says "type here".
 */
export const inputClass =
  "w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-[13px] text-fg placeholder:text-fg-subtle hover:border-line-strong focus:border-accent focus:outline-none";

/**
 * A native select wearing the app's clothes. The menu is still the OS's — that
 * part is better than anything hand-rolled — but the closed state has to match
 * the buttons beside it, and an unstyled select never will.
 */
export function Select({
  className,
  size = "md",
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> & { size?: ButtonSize }) {
  // Width classes belong on the wrapper, not the select: the chevron is
  // positioned against the wrapper, so a select narrower than its container
  // would leave the arrow floating in space.
  return (
    <span className={clsx("relative inline-flex min-w-0 items-center", className)}>
      <select
        {...props}
        className={clsx(
          "w-full min-w-0 appearance-none truncate rounded-md border border-line bg-canvas pr-7 pl-2.5 text-[13px] text-fg",
          "hover:border-line-strong focus:border-accent focus:outline-none",
          "disabled:pointer-events-none disabled:opacity-40",
          size === "sm" ? "h-7" : "h-8",
        )}
      />
      <ChevronDown
        className="pointer-events-none absolute right-2 size-3.5 text-fg-subtle"
        strokeWidth={1.75}
        aria-hidden
      />
    </span>
  );
}

/**
 * Segmented control: an outlined track with one filled segment.
 *
 * Selection is carried by a lighter fill and a heavier weight rather than by
 * color, so these never compete with the one white primary button on the page.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: { id: T; label: ReactNode; hint?: string }[];
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={clsx(
        "inline-flex h-8 items-center gap-0.5 rounded-md border border-line bg-surface p-0.5",
        className,
      )}
    >
      {options.map((option) => {
        const active = option.id === value;
        return (
          <Tooltip key={option.id} content={option.hint}>
            <button
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(option.id)}
              className={clsx(
                "inline-flex h-6 items-center gap-1.5 rounded px-2.5 text-[13px] whitespace-nowrap",
                active ? "bg-active font-medium text-fg" : "text-fg-muted hover:text-fg",
              )}
            >
              {option.label}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/**
 * Confirmation for an action that cannot be undone.
 *
 * Cancel takes focus rather than confirm, so the reflex of hitting Enter on a
 * dialog that appeared unexpectedly does not perform the destructive thing.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <div
        aria-hidden
        onClick={busy ? undefined : onCancel}
        className="absolute inset-0 bg-canvas/80 backdrop-blur-[2px]"
      />
      <div className="relative w-full max-w-sm rounded-lg border border-line bg-surface p-5 shadow-overlay">
        <h2 id="confirm-title" className="font-display text-[15px] font-semibold">
          {title}
        </h2>
        {children ? <div className="mt-2 text-[13px] leading-relaxed text-fg-muted">{children}</div> : null}
        <div className="mt-5 flex justify-end gap-2">
          <Button autoFocus variant="secondary" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={onConfirm}
            className="border-danger-border bg-danger-bg"
          >
            {busy ? <Spinner /> : null}
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
