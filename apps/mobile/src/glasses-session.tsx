import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useGlassesModeRuntime } from "./glasses-mode-runtime";

type GlassesSession = {
  busy: boolean;
  error: string;
  hint: string;
};

const Context = createContext<GlassesSession>({ busy: false, error: "", hint: "" });
export const useGlassesSession = () => useContext(Context);

export function GlassesModeProvider({ children }: { children: ReactNode }) {
  const { busy, error, hint } = useGlassesModeRuntime();
  const value = useMemo(() => ({ busy, error, hint }), [busy, error, hint]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
