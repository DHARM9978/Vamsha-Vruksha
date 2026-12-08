import { createContext, useContext } from "react";

import type { AppOutletContext } from "@/types";

export const AppSessionContext = createContext<AppOutletContext | null>(null);

export function useAppSession(): AppOutletContext {
  const context = useContext(AppSessionContext);

  if (!context) {
    throw new Error("useAppSession must be used inside AppSessionProvider.");
  }

  return context;
}
