"use client";

/**
 * Light/dark selection.
 *
 * The palettes themselves live in `globals.css`; all this does is decide which
 * `data-theme` sits on `<html>`. Order of authority is the explicit choice in
 * localStorage, then the OS preference, then dark.
 *
 * Nothing here reads from the daemon or LaunchDarkly on purpose. A theme has to
 * be right on the very first frame, and anything that has to round-trip can't
 * be.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Theme = "light" | "dark";

const STORAGE_KEY = "swf.theme";

/**
 * Runs synchronously in `<head>`, before the first paint and long before React
 * hydrates. Without it the document would paint dark, then snap to light a beat
 * later for anyone who picked light — the flash every theme toggle has to solve.
 *
 * It is deliberately dependency-free and wrapped in a try/catch: localStorage
 * throws outright in some privacy modes, and a theme is not worth a blank page.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var s=localStorage.getItem(${JSON.stringify(STORAGE_KEY)});var t=s==="light"||s==="dark"?s:(window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark");document.documentElement.setAttribute("data-theme",t);}catch(e){document.documentElement.setAttribute("data-theme","dark");}})();`;

interface ThemeValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeValue>({
  theme: "dark",
  setTheme: () => {},
  toggleTheme: () => {},
});

function readStoredTheme(): Theme | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : null;
  } catch {
    return null;
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Starts dark to match the server-rendered markup. The effect below adopts
  // whatever the init script already resolved, so this value is only ever
  // visible to React, never to the user.
  const [theme, setThemeState] = useState<Theme>("dark");

  useEffect(() => {
    const applied = document.documentElement.getAttribute("data-theme");
    setThemeState(applied === "light" ? "light" : "dark");
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Private browsing. The theme still applies for this session.
    }
  }, []);

  // Follow the OS while the user hasn't overridden it — someone on a scheduled
  // light/dark switch shouldn't have to come back here at sunset.
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (event: MediaQueryListEvent): void => {
      if (readStoredTheme()) return;
      const next: Theme = event.matches ? "light" : "dark";
      setThemeState(next);
      document.documentElement.setAttribute("data-theme", next);
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const value = useMemo<ThemeValue>(
    () => ({ theme, setTheme, toggleTheme: () => setTheme(theme === "dark" ? "light" : "dark") }),
    [theme, setTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  return useContext(ThemeContext);
}
