import { createContext, use } from "react";

export const TabBarInset = createContext(0);

/** How much of the bottom of a tab's page the floating Android tab bar covers; 0 on iOS and outside the tabs. */
export const useTabBarInset = () => use(TabBarInset);
