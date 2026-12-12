import { type ColorValue } from "react-native";
import { type NativePickerIconName } from "../native-picker-icon";

type MenuItem = {
  id: string;
  title: string;
  systemImage?: string;
  icon?: NativePickerIconName;
  checked?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  subtitle?: string;
  submenu?: MenuItem[];
};

export type MenuSection = { title?: string; items: MenuItem[] };

export type NativeMenuTrigger = {
  title?: string;
  icon?: NativePickerIconName;
  /** The desktop icon an icon-only SwiftUI trigger draws in place of `systemImage`. */
  image?: NativePickerIconName;
  systemImage: string;
  disabled?: boolean;
  maxWidth?: number;
  minHeight?: number;
  fontSize?: number;
  showIcon?: boolean;
  iconSize?: number;
  menuTint?: ColorValue;
  rotation?: number;
};
