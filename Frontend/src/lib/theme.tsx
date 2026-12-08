import { useEffect, useState, type ReactNode } from "react";

import { applyTheme, ThemeContext, type Theme } from "@/lib/theme-context";

const STORAGE_KEY = "vv.theme";

/**
 * ThemeProvider — the single source of theme truth. All components read the
 * theme from here (backed by CSS variables); no component ever branches on
 * hard-coded theme checks.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() =>
    typeof window !== "undefined" && document.documentElement.classList.contains("dark")
      ? "dark"
      : "light",
  );

  useEffect(() => {
    applyTheme(theme);

    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  const value = {
    theme,
    toggle: () => setTheme((current) => (current === "dark" ? "light" : "dark")),
  };

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
