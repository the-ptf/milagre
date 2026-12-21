import type { UsageDisplay } from "@milagre/shared/usage";
import { phoneSetting } from "./device-setting";
import { readUsageDisplay, saveUsageDisplay } from "./hosts-native";

export const useUsageDisplay = phoneSetting<UsageDisplay>("used", readUsageDisplay, saveUsageDisplay);
void useUsageDisplay.load();
