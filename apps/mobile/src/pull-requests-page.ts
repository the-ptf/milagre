import {
  PULL_REQUEST_FILTER_CHOICES,
  PULL_REQUEST_FILTER_DEFAULTS,
  PULL_REQUEST_SORTS,
  PULL_REQUEST_SORT_DEFAULT,
  pullRequestChips,
  pullRequestFilterValues,
  pullRequestFiltersChanged,
  type PullRequestChipOption,
  type PullRequestFilterChip,
  type PullRequestFilters,
  type PullRequestRow,
  type PullRequestSort,
} from "@milagre/shared/pull-request-list";
import type { MenuSection } from "./primitives/menu";

export type PullRequestsSettings = { filters: PullRequestFilters; sort: PullRequestSort };
export type FilterChipMenu = { id: PullRequestFilterChip["id"]; title: string; value: string; changed: boolean; sections: MenuSection[] };

export const PULL_REQUESTS_DEFAULTS: PullRequestsSettings = { filters: { ...PULL_REQUEST_FILTER_DEFAULTS }, sort: PULL_REQUEST_SORT_DEFAULT };
export const RESET_FILTERS = "reset";

type FixedKey = keyof typeof PULL_REQUEST_FILTER_CHOICES;

const item = (key: string, option: PullRequestChipOption) => ({
  id: option.value === null ? `any:${key}` : `${key}:${option.value}`,
  title: option.label,
  checked: option.checked,
});

/** The chip row's menus: each chip opens its own choices, More a submenu per filter it holds. */
export function pullRequestChipMenus(settings: PullRequestsSettings, rows: readonly PullRequestRow[]): FilterChipMenu[] {
  return pullRequestChips(settings.filters, settings.sort, pullRequestFilterValues(rows)).map((chip) => ({
    id: chip.id,
    title: chip.title,
    value: chip.value,
    changed: chip.changed,
    sections: chip.groups
      ? [
          {
            items: chip.groups.map((group) => ({
              id: group.id,
              title: group.title,
              subtitle: group.value,
              submenu: group.options.map((option) => item(group.id, option)),
            })),
          },
        ]
      : [{ title: chip.title, items: chip.options.map((option) => item(chip.id, option)) }],
  }));
}

export const filtersChanged = (settings: PullRequestsSettings) => pullRequestFiltersChanged(settings.filters, settings.sort);

/** The settings after picking a menu item's `id`. */
export function applyFilterChoice(settings: PullRequestsSettings, id: string): PullRequestsSettings {
  if (id === RESET_FILTERS) return PULL_REQUESTS_DEFAULTS;
  const at = id.indexOf(":");
  if (at < 0) return settings;
  const kind = id.slice(0, at);
  const value = id.slice(at + 1);
  if (kind === "sort") return PULL_REQUEST_SORTS.some((choice) => choice.id === value) ? { ...settings, sort: value as PullRequestSort } : settings;
  if (kind === "any") return value in settings.filters ? { ...settings, filters: { ...settings.filters, [value]: null } } : settings;
  if (!(kind in settings.filters)) return settings;
  if (kind in PULL_REQUEST_FILTER_CHOICES && !PULL_REQUEST_FILTER_CHOICES[kind as FixedKey].some((choice) => choice.id === value)) return settings;
  return { ...settings, filters: { ...settings.filters, [kind]: value } };
}

export { reviewForMePrompt as reviewPrompt } from "@milagre/shared/pr-review";

/** Whether `prompt` names `url` itself, not a longer URL it begins (`…/pull/12` in `…/pull/123`). */
export function mentionsUrl(prompt: string, url: string) {
  if (!url) return false;
  for (let at = prompt.indexOf(url); at >= 0; at = prompt.indexOf(url, at + 1)) {
    const next = prompt[at + url.length] ?? "";
    if (!/[\w/#?-]/.test(next)) return true;
  }
  return false;
}

/** The PR urls an open Orchestrator task is reviewing: not done and not failed. */
export function reviewingUrls(urls: readonly string[], items: readonly { task: { prompt: string }; column: string; kind: string }[]): ReadonlySet<string> {
  const open = items.filter((item) => item.column !== "done" && item.kind !== "failed");
  return new Set(urls.filter((url) => open.some((item) => mentionsUrl(item.task.prompt, url))));
}
