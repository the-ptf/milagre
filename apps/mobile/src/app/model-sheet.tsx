import { installableProviders, pickerProviders, providerName } from "@milagre/shared/providers";
import { modelMatches } from "@milagre/shared/model-options";
import { effortPick, modelPinKey, pickerEffort, pickerEfforts, pinnedFirst } from "@milagre/shared/model-pins";
import { projectOfKey } from "@milagre/shared/agent-runs";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { Add01Icon, Cancel01Icon, Search01Icon, Tick02Icon } from "../icon-data";
import type { AgentCliStatus, ModelProvider } from "@milagre/shared/model";
import { useComposer, useSession } from "../session";
import { PermissionChip, useChatPermissionMode } from "../agent-controls";
import { modelsFor, selectedModel, afterSheet, type MobileModel, type TurnPreferences } from "../turn-options";
import { Icon, ProviderLogo } from "../icons";
import { ProviderSetupNotice } from "../provider-setup-notice";
import { InstallOffer } from "../install-offer";
import { ultraRumble } from "../ultra-haptics";
import { useModelPins } from "../model-pins";
import { ModelAccountChip } from "../model-account-chip";
import { EffortPanel, FastChip, ModelRow } from "../model-sheet-parts";
import { Chip, CircleButton, Field, InlineError, SectionLabel, SheetHeader, useSheetBottomInset, useStyles } from "../ui";
import { radius, space } from "../design-tokens";
import { useTheme } from "../theme";

const SEARCH_FROM = 12;

export default function ModelSheet() {
  const { colors } = useTheme();
  const styles = useStyles();
  const bottomInset = useSheetBottomInset();
  const params = useLocalSearchParams<{ chatId: string; hostId?: string; model?: string; provider?: string; on?: string; busy?: string }>();
  const session = useSession();
  const composer = useComposer();
  const saved = composer.preferences[params.chatId] || composer.defaults;
  const [initial] = useState<TurnPreferences>(() => ({
    ...saved,
    provider: (params.provider as ModelProvider | undefined) || saved.provider,
    model: params.model || saved.model,
  }));
  const [draft, setDraft] = useState<TurnPreferences>(initial);
  const busy = params.busy === "1";
  const model = selectedModel(draft.provider, draft.model, session.models);
  const models = modelsFor(draft.provider, session.models);
  if (!models.some((item) => item.id === model.id)) models.unshift(model);
  const [query, setQuery] = useState("");
  const installable = installableProviders(session.cliStatus);
  const [adding, setAdding] = useState(false);
  // Pi can list hundreds of hosted models (OpenRouter alone), so a long list gets a search and provider headings.
  const searchable = models.length > SEARCH_FROM;
  const shown = searchable ? models.filter((item) => modelMatches(item, query)) : models;
  const grouped = new Set(shown.map((item) => item.group).filter(Boolean)).size > 1;
  const levels = pickerEfforts(model);
  const effort = pickerEffort(model, draft.effort, !!draft.ultracode);
  const [pins, togglePin] = useModelPins();
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const [closing, setClosing] = useState(false);
  const [panelHeight, setPanelHeight] = useState(0);
  const hasSettings = levels.length > 0;
  const permissionMode = useChatPermissionMode(params.chatId);
  usePreventRemove(dirty && !closing, ({ repeat }) =>
    Alert.alert("Discard changes?", "Your model and effort picks will not be applied.", [
      { text: "Keep editing", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: () => {
          setClosing(true);
          repeat();
        },
      },
    ]),
  );
  const close = (apply: boolean) => {
    if (apply) {
      if (/#new:/.test(params.chatId)) composer.setDefaultModel({ ...draft, model: model.id });
      composer.setPreferences((current) => ({
        ...current,
        [params.chatId]: afterSheet({ ...draft, model: model.id }, params.on as ModelProvider | undefined, current[params.chatId] || composer.defaults),
      }));
    }
    setClosing(true);
    setTimeout(() => router.back(), 0);
  };
  const cli = session.cliStatus?.[draft.provider];
  const { pinned, rest } = query ? { pinned: [], rest: shown } : pinnedFirst(shown, pins);
  const rows = (list: MobileModel[], heading?: string) =>
    list.map((item, index) => (
      <View key={item.id}>
        {heading && index === 0 ? (
          <SectionLabel flush style={{ paddingTop: heading === "All models" ? 16 : 0 }}>
            {heading}
          </SectionLabel>
        ) : grouped && item.group !== list[index - 1]?.group ? (
          <SectionLabel flush style={{ paddingTop: index > 0 ? 16 : 0 }}>
            {item.group ?? ""}
          </SectionLabel>
        ) : (
          index > 0 && <View style={styles.separator} />
        )}
        <ModelRow
          model={item}
          checked={item.id === model.id}
          pinned={pins.includes(modelPinKey(item))}
          onPress={() => setDraft((current) => ({ ...current, model: item.id }))}
          onPin={togglePin && (() => togglePin(item))}
        />
      </View>
    ));
  return (
    <View collapsable={false} style={styles.screen}>
      <ScrollView
        style={{ flex: 1 }}
        stickyHeaderIndices={[0]}
        contentContainerStyle={{ paddingBottom: 16 + panelHeight }}
        scrollIndicatorInsets={{ bottom: panelHeight }}
      >
        <View style={{ backgroundColor: colors.page }}>
          <SheetHeader
            title="Model"
            style={{ backgroundColor: colors.page }}
            leading={<CircleButton label="Cancel" icon={Cancel01Icon} onPress={() => close(false)} />}
            trailing={<CircleButton label="Done" icon={Tick02Icon} filled onPress={() => close(true)} />}
          />
          <ProviderChips
            providers={pickerProviders(session.cliStatus, initial.provider, draft.provider)}
            provider={adding ? null : draft.provider}
            cliStatus={session.cliStatus}
            canAdd={installable.length > 0}
            adding={adding}
            onProviderChange={(provider) => {
              setAdding(false);
              setQuery("");
              setDraft((current) => ({ ...current, provider, model: "", fastMode: false, ultracode: false }));
            }}
            onAdd={() => setAdding(true)}
          />
        </View>
        {adding ? (
          <View style={{ paddingHorizontal: 16, gap: 12 }}>
            {installable.map((provider) => (
              <InstallOffer key={provider} provider={provider} />
            ))}
          </View>
        ) : (
          <View accessibilityRole="radiogroup" accessibilityLabel="Model" style={{ paddingHorizontal: 16 }}>
            {busy && <Text style={[styles.caption, { paddingBottom: 8 }]}>Changes apply to your next message. This turn keeps its settings.</Text>}
            {cli?.state === "logged-out" ? (
              <View style={{ paddingBottom: 12 }}>
                <ProviderSetupNotice
                  provider={draft.provider}
                  onOpenAccounts={() => router.push({ pathname: "/accounts", params: { hostId: session.client?.url } })}
                />
              </View>
            ) : cli && cli.state !== "ready" ? (
              <InlineError warning message={cli.message || `${providerName(draft.provider)} is ${cli.state}.`} style={{ paddingBottom: 8 }} />
            ) : null}
            {searchable && (
              <Field
                label="Search models"
                hideLabel
                placeholder="Search models"
                value={query}
                onChangeText={setQuery}
                returnKeyType="search"
                autoCapitalize="none"
                autoCorrect={false}
                leading={<Icon icon={Search01Icon} tone="ink3" size={16} />}
                containerStyle={{ paddingBottom: space.md }}
              />
            )}
            {shown.length === 0 && <Text style={[styles.caption, { paddingVertical: 8 }]}>No models found</Text>}
            {pinned.length > 0 ? (
              <>
                {rows(pinned, "Pinned")}
                {rows(rest, "All models")}
              </>
            ) : (
              rows(rest)
            )}
          </View>
        )}
      </ScrollView>
      <View
        onLayout={(event) => setPanelHeight(event.nativeEvent.layout.height)}
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: colors.canvas,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.line,
          paddingHorizontal: 16,
          paddingTop: hasSettings ? 16 : 4,
          paddingBottom: bottomInset,
          gap: hasSettings ? 16 : 0,
        }}
      >
        {effort && (
          <EffortPanel
            modelName={model.name}
            levels={levels}
            effort={effort}
            onChange={(level) => {
              if (level === "ultra") ultraRumble();
              setDraft((current) => ({ ...current, ...effortPick(model, level) }));
            }}
          />
        )}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {model.fastMode && <FastChip value={draft.fastMode} onChange={(value) => setDraft((current) => ({ ...current, fastMode: value }))} />}
          <View style={{ flexShrink: 1 }}>
            {params.hostId && session.client?.url === params.hostId && (
              <ModelAccountChip
                key={JSON.stringify([params.hostId, params.chatId, draft.provider])}
                client={session.client}
                scopeKey={projectOfKey(params.chatId)}
                provider={draft.provider}
              />
            )}
          </View>
          <View style={{ flex: 1 }} />
          <PermissionChip mode={permissionMode} onPress={() => router.push({ pathname: "/permission-sheet", params: { chatId: params.chatId } })} />
        </View>
      </View>
    </View>
  );
}

/** The provider chips under the sheet's title, and an Add chip that offers an opt-in agent that isn't installed. */
function ProviderChips({
  providers,
  provider: current,
  cliStatus,
  canAdd,
  adding,
  onProviderChange,
  onAdd,
}: {
  providers: ModelProvider[];
  provider: ModelProvider | null;
  cliStatus: AgentCliStatus | null | undefined;
  canAdd: boolean;
  adding: boolean;
  onProviderChange: (provider: ModelProvider) => void;
  onAdd: () => void;
}) {
  const { colors } = useTheme();
  return (
    <ScrollView
      horizontal
      accessibilityRole="tablist"
      showsHorizontalScrollIndicator={false}
      style={{ backgroundColor: colors.page }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 }}
    >
      {providers.map((provider) => {
        const on = provider === current;
        const problem = cliStatus?.[provider] && cliStatus[provider].state !== "ready";
        return (
          <Chip
            key={provider}
            role="tab"
            label={providerName(provider)}
            selected={on}
            onPress={() => onProviderChange(provider)}
            leading={<ProviderLogo provider={provider} size={16} inverted={on} />}
            trailing={problem ? <View style={{ width: 6, height: 6, borderRadius: radius.full, backgroundColor: colors.orange }} /> : undefined}
          />
        );
      })}
      {canAdd && (
        <Chip role="tab" label="Add" selected={adding} onPress={onAdd} leading={<Icon icon={Add01Icon} size={16} tone={adding ? "onInk" : "ink2"} />} />
      )}
    </ScrollView>
  );
}
