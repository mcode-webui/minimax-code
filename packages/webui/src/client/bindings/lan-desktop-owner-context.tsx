// React context binding for the single application-owned LAN Desktop owner.

import { createContext, useContext, type ReactNode } from "react";
import type { WebuiLanDesktopOwner } from "../features/lan-desktop/application/lan-desktop-owner.js";

const LanDesktopOwnerContext = createContext<WebuiLanDesktopOwner | null>(null);

export function WebuiLanDesktopOwnerProvider({
  owner,
  children,
}: {
  readonly owner: WebuiLanDesktopOwner;
  readonly children: ReactNode;
}) {
  return (
    <LanDesktopOwnerContext.Provider value={owner}>
      {children}
    </LanDesktopOwnerContext.Provider>
  );
}

export function useWebuiLanDesktopOwner(): WebuiLanDesktopOwner | null {
  return useContext(LanDesktopOwnerContext);
}
