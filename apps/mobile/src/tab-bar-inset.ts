import { createContext, use } from "react";

export const TabBarInset = createContext(0);

/** How much of the bottom of a tab's page the floating tab bar covers (Android and iPad); 0 on iPhone and outside the tabs. */
export const useTabBarInset = () => use(TabBarInset);
