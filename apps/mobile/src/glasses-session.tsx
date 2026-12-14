import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useGlassesModeRuntime } from "./glasses-mode-runtime";

type GlassesSession = {
  error: string;
  hint: string;
};

const Context = createContext<GlassesSession>({ error: "", hint: "" });
export const useGlassesSession = () => useContext(Context);

export function GlassesModeProvider({ children }: { children: ReactNode }) {
  const { error, hint } = useGlassesModeRuntime();
  const value = useMemo(() => ({ error, hint }), [error, hint]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
