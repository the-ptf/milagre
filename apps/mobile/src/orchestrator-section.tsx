import { SIDEBAR_BABYSIT_DESCRIPTION } from "@milagre/shared/angelo-babysit";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ArrowDown01Icon } from "./icon-data";
import { MASCOT_AVATARS, MASCOT_COLORS, VETO_SECONDS, type AutopilotMode, type BabysitTakeOver, type OrchestratorSettings } from "@milagre/shared/orchestrator";
import type { AgentModels } from "@milagre/shared/model";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { Mascot } from "./mascot";
import type { MenuSection } from "./primitives/menu";
import { modelName } from "./orchestrator-board";
import { Findable } from "./settings-find";
import { Group } from "./settings-list";
import { useTheme } from "./theme";
import { modelsFor } from "./turn-options";
import { DISABLED_OPACITY, Field, PullDown, Segmented, Toggle, useStyles } from "./ui";

type Save = (patch: Partial<OrchestratorSettings>) => void;

const AUTOPILOT: { value: AutopilotMode; title: string; hint: string }[] = [
  {
    value: "answer",
    title: "Answer for me",
    hint: "Answers questions and approvals in the tasks it started, and notes why on the card. You can undo any answer.",
  },
  { value: "ask", title: "Ask me first", hint: "Proposes an answer and waits for your OK." },
  { value: "off", title: "Off", hint: "Every question and approval waits for you." },
];
const vetoLabel = (seconds: number) => (seconds === 0 ? "None" : seconds < 60 ? `${seconds} seconds` : `${seconds / 60} minutes`);

export const dimmed = (on: boolean) => (on ? null : { opacity: DISABLED_OPACITY.control });

/** A row whose value opens a native menu of checked choices. */
export function MenuRow({
  title,
  subtitle,
  value,
  sections,
  onSelect,
}: {
  title: string;
  subtitle?: string;
  value: string;
  sections: MenuSection[];
  onSelect: (id: string) => void;
}) {
  const { colors } = useTheme();
  return (
    <Findable title={title}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg, minHeight: subtitle ? 56 : 52, paddingVertical: space.md }}>
        <View style={{ flex: 1, gap: space.xs }}>
          <Text style={{ color: colors.ink, fontSize: subtitle ? type.callout : type.body, lineHeight: subtitle ? lineHeight.callout : lineHeight.body }}>
            {title}
          </Text>
          {subtitle ? <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>{subtitle}</Text> : null}
        </View>
        <PullDown label={title} sections={sections} onSelect={onSelect}>
          <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.xs, maxWidth: 200 }}>
            <Text numberOfLines={1} style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
              {value}
            </Text>
            <Icon icon={ArrowDown01Icon} tone="ink3" size={12} />
          </View>
        </PullDown>
      </View>
    </Findable>
  );
}

function AvatarPicker({ avatar, color, onPick }: { avatar: string; color: string; onPick: (avatar: string) => void }) {
  const { colors } = useTheme();
  return (
    <Findable title="Mascot avatar">
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Mascot avatar"
        style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingVertical: space.lg }}
      >
        {MASCOT_AVATARS.map((option) => (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityLabel={option.name}
            accessibilityState={{ checked: option.id === avatar }}
            onPress={() => onPick(option.id)}
            style={{
              width: 44,
              height: 44,
              borderRadius: radius.control,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 2,
              borderColor: option.id === avatar ? colors.ink : "transparent",
            }}
          >
            <Mascot size={32} color={color} avatar={option.id} />
          </Pressable>
        ))}
      </View>
    </Findable>
  );
}

function Swatches({ color, onPick }: { color: string; onPick: (color: string) => void }) {
  const { colors } = useTheme();
  return (
    <Findable title="Mascot color">
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg, paddingVertical: space.lg }}>
        <Mascot size={44} color={color} />
        <View accessibilityRole="radiogroup" accessibilityLabel="Mascot color" style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: space.md }}>
          {MASCOT_COLORS.map((swatch, index) => (
            <Pressable
              key={swatch}
              accessibilityRole="radio"
              accessibilityLabel={index === 0 ? "White" : `Color ${index + 1}`}
              accessibilityState={{ checked: swatch === color }}
              onPress={() => onPick(swatch)}
              style={{
                width: 36,
                height: 36,
                borderRadius: radius.full,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 2,
                borderColor: swatch === color ? colors.ink : "transparent",
              }}
            >
              <View style={{ width: 26, height: 26, borderRadius: radius.full, backgroundColor: swatch, borderWidth: 1, borderColor: colors.lineStrong }} />
            </Pressable>
          ))}
        </View>
      </View>
    </Findable>
  );
}

function NameRow({ name, onSave }: { name: string; onSave: (name: string) => void }) {
  const styles = useStyles();
  const [draft, setDraft] = useState(name);
  const commit = () => {
    const next = draft.replace(/\s+/g, " ").trim();
    if (next && next !== name) onSave(next);
    else setDraft(name);
  };
  return (
    <Findable title="Name">
      <View style={{ paddingVertical: space.lg }}>
        <Field
          label="Name"
          value={draft}
          maxLength={40}
          trailing={<Text style={styles.caption}>{`${draft.length}/40`}</Text>}
          autoCapitalize="words"
          returnKeyType="done"
          onChangeText={setDraft}
          onBlur={commit}
          onSubmitEditing={commit}
        />
      </View>
    </Findable>
  );
}

function modelSections(choice: OrchestratorSettings["router"], models: AgentModels | null): MenuSection[] {
  return (["claude", "codex"] as const).map((provider) => ({
    title: provider === "claude" ? "Claude" : "Codex",
    items: modelsFor(provider, models).map((model) => ({
      id: `${provider}:${model.id}`,
      title: model.name,
      checked: choice.provider === provider && choice.model === model.id,
    })),
  }));
}

/** The provider and model of a picked `provider:model` row, or null for one this menu doesn't offer. */
function pickedModel(id: string): OrchestratorSettings["router"] | null {
  const [provider, ...rest] = id.split(":");
  return provider === "claude" || provider === "codex" ? { provider, model: rest.join(":") } : null;
}

const TAKE_OVER: { id: BabysitTakeOver; title: string }[] = [
  { id: "idle", title: "When the Chat is idle" },
  { id: "ask", title: "Ask once per PR" },
  { id: "now", title: "Right away" },
];

export function OrchestratorSection({
  settings,
  models,
  save,
  computers,
  starting,
  sidebar,
  voice,
  ideas,
}: {
  settings: OrchestratorSettings;
  models: AgentModels | null;
  save: Save;
  computers?: React.ReactNode;
  starting?: React.ReactNode;
  sidebar?: React.ReactNode;
  voice?: React.ReactNode;
  ideas?: React.ReactNode;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const on = settings.enabled;
  const autopilot = AUTOPILOT.find((mode) => mode.value === settings.autopilot) ?? AUTOPILOT[0];
  return (
    <View style={{ gap: space.section }}>
      <View style={[styles.card, { gap: space.xs }]}>
        <Toggle title="Turn on Angelo" selected={on} onPress={() => save({ enabled: !on })} />
        <Text style={styles.caption}>
          One box for every Project: it picks the Project, role, model and account, then runs the work as a Subchat. Off keeps your tasks.
        </Text>
        {on ? null : <Text style={styles.caption}>Turn it on to change the settings below.</Text>}
      </View>
      <View pointerEvents={on ? "auto" : "none"} style={[{ gap: space.section }, dimmed(on)]}>
        {starting}
        <Group title="Stepping into Chats" inset={0}>
          <View style={{ gap: space.xs, paddingVertical: space.md }}>
            <Toggle
              title="Suggest separate work in Chats"
              selected={!!settings.suggestSeparateWorkInChats}
              onPress={() => save({ suggestSeparateWorkInChats: !settings.suggestSeparateWorkInChats })}
            />
            <Text style={styles.caption}>
              When an agent finds work outside its Chat, Angelo offers to take it as a separate task. You approve each suggestion.
            </Text>
          </View>
          <View
            pointerEvents={settings.suggestSeparateWorkInChats ? "auto" : "none"}
            accessibilityElementsHidden={!settings.suggestSeparateWorkInChats}
            importantForAccessibility={settings.suggestSeparateWorkInChats ? "auto" : "no-hide-descendants"}
            style={dimmed(!!settings.suggestSeparateWorkInChats)}
          >
            <MenuRow
              title="Which Chats"
              value={settings.suggestionScope === "all" ? "Every Chat" : "Chats I work in"}
              sections={[
                {
                  items: [
                    { id: "personal", title: "Chats I work in", checked: settings.suggestionScope !== "all" },
                    { id: "all", title: "Every Chat", checked: settings.suggestionScope === "all" },
                  ],
                },
              ]}
              onSelect={(id) => save({ suggestionScope: id === "all" ? "all" : "personal" })}
            />
          </View>
          <View style={{ gap: space.xs, paddingVertical: space.md }}>
            <Toggle
              title="Babysit PRs from sidebar Chats"
              selected={settings.babysitSidebarChats}
              onPress={() => save({ babysitSidebarChats: !settings.babysitSidebarChats })}
            />
            <Text style={styles.caption}>Needs Babysit PRs on. {SIDEBAR_BABYSIT_DESCRIPTION}</Text>
          </View>
          <View pointerEvents={settings.babysitSidebarChats ? "auto" : "none"} style={dimmed(settings.babysitSidebarChats)}>
            <MenuRow
              title="Take over"
              subtitle="Right away only reports while you work in the Chat"
              value={TAKE_OVER.find((option) => option.id === settings.babysitTakeOver)?.title ?? "When the Chat is idle"}
              sections={[{ items: TAKE_OVER.map((option) => ({ ...option, checked: option.id === settings.babysitTakeOver })) }]}
              onSelect={(id) => save({ babysitTakeOver: TAKE_OVER.find((option) => option.id === id)?.id ?? "idle" })}
            />
          </View>
        </Group>
        <Group title="Babysitting" inset={0}>
          <View style={{ gap: space.xs, paddingVertical: space.md }}>
            <Toggle title="Babysit PRs from Angelo's tasks" selected={settings.babysitTasks} onPress={() => save({ babysitTasks: !settings.babysitTasks })} />
            <Text style={styles.caption}>Works even with Babysit PRs off</Text>
          </View>
          <View style={{ gap: space.xs, paddingVertical: space.md }}>
            <Toggle title="Use my memory" selected={settings.babysitMemory} onPress={() => save({ babysitMemory: !settings.babysitMemory })} />
            <Text style={styles.caption}>Passes follow what Angelo remembers about how you work</Text>
          </View>
          <View style={{ gap: space.xs, paddingVertical: space.md }}>
            <Toggle title="Learn from babysitting" selected={settings.babysitLearn} onPress={() => save({ babysitLearn: !settings.babysitLearn })} />
            <Text style={styles.caption}>
              Learns from your answers in the tray. Suggestions from code review comments stay off until you enable them in Memory.
            </Text>
          </View>
          <View style={{ gap: space.xs, paddingVertical: space.md }}>
            <Toggle
              title="Tell me when a PR is ready"
              selected={settings.babysitNotifyReady}
              onPress={() => save({ babysitNotifyReady: !settings.babysitNotifyReady })}
            />
            <Text style={styles.caption}>A notification when nothing stands between it and merging</Text>
          </View>
          <Text style={[styles.caption, { paddingBottom: space.md }]}>Level, interval and stop rules come from Settings › Babysit PRs.</Text>
        </Group>
        <Group title="Routing" inset={0}>
          <MenuRow
            title="Router model"
            subtitle="Reads your prompt, notes and Project hints, on your account"
            value={modelName(settings.router.provider, settings.router.model, models)}
            sections={modelSections(settings.router, models)}
            onSelect={(id) => {
              const router = pickedModel(id);
              if (router) save({ router });
            }}
          />
          <MenuRow
            title="Assistant model"
            subtitle="Answers with your Connectors, the web or files"
            value={modelName(settings.assistant.provider, settings.assistant.model, models)}
            sections={modelSections(settings.assistant, models)}
            onSelect={(id) => {
              const assistant = pickedModel(id);
              if (assistant) save({ assistant });
            }}
          />
          <MenuRow
            title="When no Project fits"
            subtitle={settings.whenUnsure === "ask" ? "The task waits in Needs you until you pick" : "Runs in the closest match; you can re-route it"}
            value={settings.whenUnsure === "ask" ? "Ask me" : "Best guess"}
            sections={[
              {
                items: [
                  { id: "ask", title: "Ask me", checked: settings.whenUnsure === "ask" },
                  { id: "guess", title: "Best guess", checked: settings.whenUnsure === "guess" },
                ],
              },
            ]}
            onSelect={(id) => save({ whenUnsure: id === "guess" ? "guess" : "ask" })}
          />
          <MenuRow
            title="Account"
            subtitle={settings.account === "least-used" ? "Spreads work and skips an account at its limit" : "Uses the account each Project already picked"}
            value={settings.account === "least-used" ? "Least used today" : "Project's account"}
            sections={[
              {
                items: [
                  { id: "least-used", title: "Least used today", checked: settings.account === "least-used" },
                  { id: "project", title: "Project's account", checked: settings.account === "project" },
                ],
              },
            ]}
            onSelect={(id) => save({ account: id === "project" ? "project" : "least-used" })}
          />
        </Group>
        <Group
          title="Autopilot"
          inset={0}
          footer={
            settings.autopilot === "off" ? undefined : "Always asks you before merging, pushing to main, deleting, deploying, paying or messaging someone."
          }
        >
          <View style={{ gap: space.md, paddingVertical: space.lg }}>
            <Text style={{ color: colors.ink, fontSize: type.body, lineHeight: lineHeight.body }}>Answer threads for me</Text>
            <Segmented
              label="Answer threads for me"
              value={settings.autopilot}
              options={AUTOPILOT.map(({ value, title }) => ({ value, title }))}
              onChange={(value) => save({ autopilot: AUTOPILOT.find((mode) => mode.value === value)?.value ?? "answer" })}
            />
            <Text style={styles.caption}>{autopilot?.hint}</Text>
          </View>
          {settings.autopilot !== "off" ? (
            <MenuRow
              title="Time to veto"
              subtitle="How long it waits when unsure, so you can step in"
              value={vetoLabel(settings.vetoSeconds)}
              sections={[
                { items: VETO_SECONDS.map((seconds) => ({ id: String(seconds), title: vetoLabel(seconds), checked: settings.vetoSeconds === seconds })) },
              ]}
              onSelect={(id) => save({ vetoSeconds: Number(id) })}
            />
          ) : null}
        </Group>
        {sidebar}
        <Group title="Look" inset={0}>
          <Swatches color={settings.mascotColor} onPick={(mascotColor) => save({ mascotColor })} />
          <AvatarPicker avatar={settings.mascotAvatar} color={settings.mascotColor} onPick={(mascotAvatar) => save({ mascotAvatar })} />
          <NameRow key={settings.name} name={settings.name} onSave={(name) => save({ name })} />
        </Group>
        {voice}
        {ideas}
        {computers ? (
          <Group title="Computers" inset={0}>
            <View style={{ gap: space.xs, paddingVertical: space.md }}>
              <Toggle
                title="Use other computers"
                selected={settings.useOtherComputers}
                onPress={() => save({ useOtherComputers: !settings.useOtherComputers })}
              />
              <Text style={styles.caption}>When a Project is on several computers, a task runs where there is the most room.</Text>
            </View>
            {computers}
          </Group>
        ) : null}
      </View>
    </View>
  );
}
