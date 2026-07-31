"use client";

import clsx from "clsx";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/lib/theme";

/**
 * Shows the theme you're in, not the one you'd switch to. The label carries the
 * destination so the icon doesn't have to answer both questions at once.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const label = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  const Icon = theme === "dark" ? Moon : Sun;

  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={label}
      aria-label={label}
      className={clsx(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-md text-fg-subtle",
        "hover:bg-raised hover:text-fg",
        className,
      )}
    >
      <Icon className="size-3.5" strokeWidth={1.75} aria-hidden />
    </button>
  );
}
