import type { ReactNode } from "react";

import { AppSessionContext } from "@/lib/app-session-context";
import type { AppOutletContext } from "@/types";

interface AppSessionProviderProps {
  value: AppOutletContext;
  children: ReactNode;
}

export function AppSessionProvider({ value, children }: AppSessionProviderProps) {
  return <AppSessionContext.Provider value={value}>{children}</AppSessionContext.Provider>;
}
