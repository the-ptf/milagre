import { ProviderCliNotice, type PickerCliActions } from "./ProviderCliNotice";
import { Fragment, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Add01Icon, ChatGptIcon, Search01Icon, StarIcon } from "@hugeicons/core-free-icons";
import { effortPick, modelPinKey, pickerEffort, pickerEfforts, pinnedFirst } from "@milagre/shared/model-pins";
import { installableProviders, providerName } from "@milagre/shared/providers";
import type { AgentCliStatus, EffortLevel, ModelCapability, ModelOption, ModelProvider, PermissionMode } from "../model";
import { capabilityFor, modelMatches } from "../model";
import { cliMessage, cliTabLabel } from "../lib/cli-status";
import { useModelPins } from "../lib/model-pins";
import { ProviderLogo } from "./ProviderLogo";
import { InstallOffer } from "./InstallOffer";
import { ModelPickerFooter } from "./ModelPickerFooter";
import { ModelPickerRow, modelRowId } from "./ModelPickerRow";
import { EmptyState } from "./primitives/EmptyState";
import { ScrollArea } from "./primitives/ScrollArea";
import { FieldGroup } from "./primitives/Field";
import { Icon } from "./primitives/Icon";
import { SectionLabel } from "./primitives/SectionLabel";
import Tooltip from "./primitives/Tooltip";

export { PERMISSION_ICONS } from "./ModelPickerFooter";

type Preview = { key: string; level: EffortLevel };

function focusRowControl(id: string) {
  const button = document.getElementById(id)?.querySelector<HTMLButtonElement>('[data-effort][aria-pressed="true"], [data-model-pin]');
  button?.focus();
  return Boolean(button);
}

function GridNotice({ children }: { children: ReactNode }) {
  return (
    <div role="row">
      <div role="gridcell">{children}</div>
    </div>
  );
}

function PickerHeading({ title, separated }: { title: string; separated: boolean }) {
  return (
    <GridNotice>
      <SectionLabel as="div" variant="menu" className={`px-2 pb-1 ${separated ? "mt-1 border-t border-line pt-2" : "pt-1"}`}>
        {title}
      </SectionLabel>
    </GridNotice>
  );
}

export function ModelPicker({
  scope,
  style,
  providers,
  provider,
  onProviderChange,
  models,
  query,
  onQueryChange,
  cliStatus,
  cliActions,
  selectedModel,
  onModelChange,
  capability,
  capabilityOf,
  effort,
  onEffortChange,
  fastMode,
  onFastModeChange,
  ultracode,
  onUltracodeChange,
  permissionMode,
  onPermissionModeChange,
  onDone,
}: {
  scope?: string;
  style: CSSProperties;
  providers: ModelProvider[];
  provider: ModelProvider;
  onProviderChange: (provider: ModelProvider) => void;
  models: ModelOption[];
  query: string;
  onQueryChange: (query: string) => void;
  cliStatus: AgentCliStatus | null;
  cliActions?: PickerCliActions;
  selectedModel: ModelOption;
  onModelChange: (model: ModelOption, effort?: EffortLevel) => void;
  capability: ModelCapability;
  capabilityOf?: (model: ModelOption) => ModelCapability;
  effort?: EffortLevel;
  onEffortChange: (effort: EffortLevel) => void;
  fastMode?: boolean;
  onFastModeChange?: (on: boolean) => void;
  ultracode?: boolean;
  onUltracodeChange?: (on: boolean) => void;
  permissionMode?: PermissionMode;
  onPermissionModeChange?: (mode: PermissionMode) => void;
  onDone?: () => void;
}) {
  const [pins, togglePin] = useModelPins();
  const [favorites, setFavorites] = useState(false);
  const [adding, setAdding] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const installable = installableProviders(cliStatus);
  const searching = query.trim().length > 0;
  const isSelected = (model: ModelOption) => model.provider === selectedModel.provider && model.id === selectedModel.id;
  const ownCapability = (model: ModelOption) => {
    const own = isSelected(model) ? capability : (capabilityOf?.(model) ?? capabilityFor(model, null));
    return { ...own, ultracode: own.ultracode && Boolean(onUltracodeChange) };
  };
  const matching = models.filter((model) => providers.includes(model.provider) && modelMatches(model, query));
  const scoped = searching
    ? matching
    : favorites
      ? pins.flatMap((key) => matching.filter((model) => modelPinKey(model) === key))
      : matching.filter((model) => model.provider === provider);
  const { pinned, rest } = searching || favorites ? { pinned: [], rest: scoped } : pinnedFirst(scoped, pins);
  const rows = [...pinned, ...rest];
  const mixed = searching || favorites;
  const grouped = !mixed && new Set(rest.map((model) => model.group).filter(Boolean)).size > 1;
  const highlighted = rows.find((model) => modelPinKey(model) === highlight);

  function shownLevel(model: ModelOption) {
    const key = modelPinKey(model);
    if (preview?.key === key) return preview.level;
    return pickerEffort(ownCapability(model), effort ?? "", ultracode ?? false);
  }

  function choose(model: ModelOption, level?: EffortLevel) {
    const own = ownCapability(model);
    const picked = level ?? shownLevel(model);
    if (picked && own.efforts.length > 0) {
      const next = effortPick(own, picked);
      if (isSelected(model)) onEffortChange(next.effort);
      else onModelChange(model, next.effort);
      if (own.ultracode) onUltracodeChange?.(next.ultracode);
    } else if (!isSelected(model)) onModelChange(model);
    setPreview(null);
    onDone?.();
  }

  function hover(model: ModelOption) {
    const key = modelPinKey(model);
    if (key === highlight) return;
    setHighlight(key);
    setPreview(null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (adding || event.target !== inputRef.current || event.nativeEvent.isComposing) return;
    if (highlighted && event.key === "Tab" && !event.shiftKey) {
      if (focusRowControl(modelRowId(listId, highlighted))) event.preventDefault();
      return;
    }
    const at = highlighted ? rows.indexOf(highlighted) : -1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      if (rows.length === 0) return;
      const next = rows[at < 0 ? (event.key === "ArrowDown" ? 0 : rows.length - 1) : (at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length];
      if (!next) return;
      hover(next);
      document.getElementById(modelRowId(listId, next))?.scrollIntoView({ block: "nearest" });
    } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && highlighted && !searching) {
      const levels = pickerEfforts(ownCapability(highlighted));
      const current = shownLevel(highlighted);
      if (levels.length === 0 || !current) return;
      event.preventDefault();
      event.stopPropagation();
      const index = Math.max(0, Math.min(levels.length - 1, levels.indexOf(current) + (event.key === "ArrowRight" ? 1 : -1)));
      setPreview({ key: modelPinKey(highlighted), level: levels[index] ?? current });
    } else if (event.key === "Enter") {
      const target = highlighted ?? rows[0];
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      choose(target);
    }
  }

  function changeQuery(value: string) {
    setHighlight(null);
    setPreview(null);
    onQueryChange(value);
  }

  const list = (
    <ScrollArea role="grid" id={listId} aria-label="Models" data-model-list className="flex max-h-[300px] flex-col gap-0.5 px-2 pt-0.5 pb-2">
      {rows.map((model, index) => {
        const key = modelPinKey(model);
        const own = ownCapability(model);
        const heading =
          pinned.length > 0 && index === 0
            ? "Pinned"
            : pinned.length > 0 && index === pinned.length
              ? "All models"
              : grouped && model.group !== rows[index - 1]?.group && index >= pinned.length
                ? model.group
                : undefined;
        return (
          <Fragment key={key}>
            {heading && <PickerHeading title={heading} separated={index > 0} />}
            <ModelPickerRow
              id={modelRowId(listId, model)}
              model={model}
              mixed={mixed}
              selected={isSelected(model)}
              highlighted={key === highlight}
              levels={pickerEfforts(own)}
              level={shownLevel(model)}
              pinned={pins.includes(key)}
              onHover={() => hover(model)}
              onPick={(level) => choose(model, level)}
              onPin={() => togglePin(model)}
            />
          </Fragment>
        );
      })}
      {rows.length === 0 && (
        <GridNotice>
          <EmptyState size="compact" title={favorites && !searching ? "Star a model to keep it here" : "No models found"} />
        </GridNotice>
      )}
    </ScrollArea>
  );

  return (
    <div
      data-picker-panel
      data-model-picker
      onKeyDown={handleKeyDown}
      className="absolute z-20 flex w-[360px] flex-col overflow-hidden rounded-card bg-surface shadow-raised"
      style={{ animation: "pop-in var(--duration-base) var(--ease-enter) backwards", ...style }}
    >
      <div className="shrink-0 px-2 pt-1.5">
        <FieldGroup
          ref={inputRef}
          role="combobox"
          aria-haspopup="grid"
          aria-label="Search models"
          aria-expanded={!adding}
          aria-controls={adding ? undefined : listId}
          aria-activedescendant={!adding && highlighted ? modelRowId(listId, highlighted) : undefined}
          fill="bare"
          className="pl-[7px]"
          leading={<Icon icon={Search01Icon} size={14} className="shrink-0 text-ink-3" />}
          value={query}
          onChange={(event) => changeQuery(event.target.value)}
          placeholder="Search models…"
          autoFocus
        />
      </div>
      <ProviderTiles
        providers={providers}
        current={adding ? "add" : favorites ? "favorites" : provider}
        cliStatus={cliStatus}
        canAdd={installable.length > 0}
        onFavorites={() => {
          setAdding(false);
          setFavorites(true);
          changeQuery("");
        }}
        onProviderChange={(item) => {
          setAdding(false);
          setFavorites(false);
          changeQuery("");
          onProviderChange(item);
        }}
        onAdd={() => setAdding(true)}
      />
      {adding ? (
        <ScrollArea data-install-offers className="flex max-h-[300px] flex-col gap-2 p-2">
          {installable.map((item) => (
            <InstallOffer key={item} provider={item} />
          ))}
        </ScrollArea>
      ) : (
        <>
          {!favorites && !searching && cliActions && cliStatus?.[provider] && cliStatus[provider].state !== "ready" && (
            <div className="px-1 pt-1.5">
              <ProviderCliNotice provider={provider} cliStatus={cliStatus} onDismiss={onDone} {...cliActions} />
            </div>
          )}
          {(favorites || searching) && (
            <SectionLabel as="div" variant="menu" className="px-4 pt-2 pb-1">
              {searching ? "All providers" : "Favorites"}
            </SectionLabel>
          )}
          {!favorites && !searching && <div className="h-1.5 shrink-0" />}
          {list}
        </>
      )}
      <ModelPickerFooter
        scope={scope}
        provider={mixed ? selectedModel.provider : provider}
        fastMode={fastMode}
        onFastModeChange={capability.fastMode ? onFastModeChange : undefined}
        permissionMode={permissionMode}
        onPermissionModeChange={onPermissionModeChange}
      />
    </div>
  );
}

/** Favorites, then one tile per provider, then a "+" that offers an opt-in agent that isn't installed. */
function ProviderTiles({
  providers,
  current,
  cliStatus,
  canAdd,
  onFavorites,
  onProviderChange,
  onAdd,
}: {
  providers: ModelProvider[];
  current: ModelProvider | "favorites" | "add";
  cliStatus: AgentCliStatus | null;
  canAdd: boolean;
  onFavorites: () => void;
  onProviderChange: (provider: ModelProvider) => void;
  onAdd: () => void;
}) {
  const tile = (on: boolean) =>
    `group/tile relative flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-control transition-colors ${on ? "bg-hover-2 text-ink" : "text-ink-3 hover:bg-hover hover:text-ink-2"}`;
  return (
    <div className="flex shrink-0 items-center gap-0.5 border-b border-line px-2 pt-0.5 pb-1.5">
      <Tooltip label="Favorites" asChild>
        <button
          type="button"
          aria-label="Favorites"
          aria-pressed={current === "favorites"}
          data-model-favorites
          onClick={onFavorites}
          className={tile(current === "favorites")}
        >
          <Icon icon={StarIcon} size={16} />
        </button>
      </Tooltip>
      <div data-provider-tabs aria-label="Providers" className="contents">
        {providers.map((item) => {
          const warning = cliTabLabel(cliStatus?.[item]);
          const on = item === current;
          return (
            <Tooltip key={item} label={cliMessage(cliStatus?.[item]) ?? providerName(item)} wrap asChild>
              <button type="button" aria-label={providerName(item)} aria-pressed={on} onClick={() => onProviderChange(item)} className={tile(on)}>
                {item === "codex" ? (
                  <Icon icon={ChatGptIcon} size={18} />
                ) : (
                  <ProviderLogo provider={item} size={18} mono className={on ? "text-ink" : "text-ink-3 transition-colors group-hover/tile:text-ink-2"} />
                )}
                {warning && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-orange" />}
              </button>
            </Tooltip>
          );
        })}
        {canAdd && (
          <Tooltip label="Add a provider" wrap asChild>
            <button
              type="button"
              aria-label="Add a provider"
              aria-pressed={current === "add"}
              data-add-provider
              onClick={onAdd}
              className={`ml-auto ${tile(current === "add")}`}
            >
              <Icon icon={Add01Icon} size={16} />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  );
}
