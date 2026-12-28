// React context carrying the application-owned Agent Hive owner.

import { createContext, useContext, type ReactElement, type ReactNode } from "react";
import type { WebuiLanHiveOwner } from "../features/lan-hive/application/lan-hive-owner.js";

const WebuiLanHiveOwnerContext = createContext<WebuiLanHiveOwner | undefined>(
  undefined,
);

export function WebuiLanHiveOwnerProvider({
  owner,
  children,
}: {
  readonly owner: WebuiLanHiveOwner;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <WebuiLanHiveOwnerContext.Provider value={owner}>
      {children}
    </WebuiLanHiveOwnerContext.Provider>
  );
}

export function useWebuiLanHiveOwner(): WebuiLanHiveOwner | undefined {
  return useContext(WebuiLanHiveOwnerContext);
}
