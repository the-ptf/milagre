import type { ComponentProps, ReactElement } from "react";
import { Stack } from "expo-router";
import type { MenuSection } from "./primitives/menu";

type SubmenuIcon = ComponentProps<typeof Stack.Toolbar.Menu>["icon"];
type ActionIcon = ComponentProps<typeof Stack.Toolbar.MenuAction>["icon"];

/** A native header menu's sections, each drawn inline with a divider between them, for a `Stack.Toolbar.Menu`. */
export function toolbarMenuSections(sections: readonly MenuSection[], onSelect: (id: string) => void): ReactElement[] {
  return sections.map((section, index) => (
    <Stack.Toolbar.Menu key={section.title ?? index} inline title={section.title}>
      {section.items.map((item) => toolbarMenuEntry(item, onSelect))}
    </Stack.Toolbar.Menu>
  ));
}

function toolbarMenuEntry(item: MenuSection["items"][number], onSelect: (id: string) => void): ReactElement {
  if (item.submenu)
    return (
      <Stack.Toolbar.Menu key={item.id} title={item.title} icon={item.systemImage as SubmenuIcon}>
        {item.submenu.map((entry) => toolbarMenuEntry(entry, onSelect))}
      </Stack.Toolbar.Menu>
    );
  return (
    <Stack.Toolbar.MenuAction
      key={item.id}
      icon={item.systemImage as ActionIcon}
      isOn={item.checked}
      subtitle={item.subtitle}
      disabled={item.disabled}
      destructive={item.destructive}
      onPress={() => onSelect(item.id)}
    >
      {item.title}
    </Stack.Toolbar.MenuAction>
  );
}
