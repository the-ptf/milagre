import type { ComponentType } from "react";
import type { ModelProvider } from "@milagre/shared/model";
import { providerName } from "@milagre/shared/providers";
import type { IconData } from "./icons";
import type { MenuSection } from "./primitives/menu";
import { PullDown } from "./ui";

type MenuItem = MenuSection["items"][number];

type ChoiceProps = {
  icon: IconData;
  label: string;
  menuLabel?: string;
  title?: string;
  value: string;
  /** What the menu's search field looks for; without it the menu is a native one. */
  search?: string | { placeholder: string; emptyLabel: string };
  items?: MenuItem[];
  sections?: MenuSection[];
  onSelect: (id: string) => void;
};

export const shows = (value: string, disabled = false) => ({ systemImage: "chevron.right", title: value, disabled });

/** A form row that opens a menu of its choices, drawn with that form's own row. */
export function choiceMenu(Row: ComponentType<{ icon: IconData; label: string; value: string }>) {
  return function ChoiceMenu({ icon, label, menuLabel = label, title = menuLabel, value, search, items, sections, onSelect }: ChoiceProps) {
    return (
      <PullDown
        label={menuLabel}
        title={title}
        sections={sections ?? [{ items: items ?? [] }]}
        searchable={typeof search === "string" ? { placeholder: `Search ${search}`, emptyLabel: `No matching ${search}` } : search}
        nativeTrigger={search ? shows(value) : undefined}
        onSelect={onSelect}
      >
        <Row icon={icon} label={label} value={value} />
      </PullDown>
    );
  };
}

export const DEFAULT = "__default";

type Model = { provider: ModelProvider; id: string; name: string };

/** The models a menu lists after its own first choice, each with its provider. */
export const modelItems = <M extends Model>(models: readonly M[], chosen: M | undefined): MenuItem[] =>
  models.map((item) => ({ id: `${item.provider}:${item.id}`, title: item.name, subtitle: providerName(item.provider), checked: item === chosen }));

export function pickedModel<Provider extends string>(choice: string) {
  const split = choice.indexOf(":");
  return { provider: choice.slice(0, split) as Provider, model: choice.slice(split + 1) };
}
