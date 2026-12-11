import { Children, type ReactNode } from "react";
import { Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import {
  ApiIcon,
  Calendar01Icon,
  Clock01Icon,
  Copy01Icon,
  Exchange01Icon,
  FlashIcon,
  Globe02Icon,
  Link02Icon,
  MagicWand01Icon,
  Refresh01Icon,
  RepeatIcon,
  Shield01Icon,
  Tag01Icon,
  UserMultipleIcon,
} from "./icon-data";
import { ROUTINE_REPEAT_PRESETS, type RoutineFormField, type RoutineFormState, type RoutineLinearEvent } from "@milagre/shared/routine-form";
import type { ModelProvider } from "@milagre/shared/model";
import type { RoutineWithRuns } from "./use-routines";
import type { modelsFor } from "./turn-options";
import type { IconData } from "./icons";
import { Field, Group, InlineError, ListRow, PillButton, PullDown, RowCheckbox, useStyles } from "./ui";
import { type } from "./design-tokens";
import type { useTheme } from "./theme";

export type Targets = { projects: { path: string; name: string; chats: { chatId: string; title: string; lastAt?: number }[] }[] };
export type LinearOptions = {
  workspaces: { id: string; name: string }[];
  teams: { key: string; name: string }[];
  labels: string[];
  states: { name: string; type: string }[];
};
export type Hook = { url: string; signed: boolean; signingHeader?: string };
export type Colors = ReturnType<typeof useTheme>["colors"];
type FormModel = ReturnType<typeof modelsFor>[number] & { provider: ModelProvider };

/** What the Routine form's sections read and change, built once per render by the form. */
export type FormContext = {
  form: RoutineFormState;
  resolved: RoutineFormState;
  routine: RoutineWithRuns | undefined;
  editing: boolean;
  flow: boolean;
  colors: Colors;
  styles: ReturnType<typeof useStyles>;
  linearOptions: LinearOptions | null | undefined;
  skills: { name: string; description?: string }[];
  targets: Targets | null | undefined;
  url: string;
  change: (patch: Partial<RoutineFormState>) => void;
  changeRunIn: (runIn: RoutineFormState["runIn"]) => void;
  problemFor: (...fields: RoutineFormField[]) => string;
  rotate: () => void;
  models: FormModel[];
  now: number;
};

export const DAY_MS = 864e5;
export const DEFAULT = "__default";
const ANY_TEAM = "__any";
export const TRIGGERS: { id: RoutineFormState["trigger"]; label: string; icon: IconData }[] = [
  { id: "schedule", label: "On a schedule", icon: Clock01Icon },
  { id: "linear", label: "Linear event", icon: Tag01Icon },
  { id: "webhook", label: "Webhook", icon: ApiIcon },
  { id: "skill", label: "Skill", icon: MagicWand01Icon },
];
const EVENTS: { id: RoutineLinearEvent; title: string }[] = [
  { id: "label-added", title: "Label added" },
  { id: "assigned", title: "Assigned to me" },
  { id: "state", title: "Moved to a state" },
  { id: "comment", title: "New comment" },
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS = [1, 2, 3, 4, 5];

export const deviceTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
/** Where Hermes lists no zones (an iOS build without full Intl data), the zones most people run their computer in. */
const COMMON_ZONES = [
  "Pacific/Honolulu",
  "America/Anchorage",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Toronto",
  "America/Mexico_City",
  "America/Bogota",
  "America/Sao_Paulo",
  "America/Argentina/Buenos_Aires",
  "Atlantic/Azores",
  "UTC",
  "Europe/London",
  "Europe/Lisbon",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Madrid",
  "Europe/Amsterdam",
  "Europe/Warsaw",
  "Europe/Athens",
  "Europe/Istanbul",
  "Africa/Lagos",
  "Africa/Johannesburg",
  "Africa/Cairo",
  "Asia/Dubai",
  "Asia/Karachi",
  "Asia/Kolkata",
  "Asia/Bangkok",
  "Asia/Singapore",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Australia/Perth",
  "Australia/Sydney",
  "Pacific/Auckland",
];

/** The zones Hermes knows (read once), else the common ones; the device's own zone is always among them. */
let zoneList: string[] | null = null;
function timezones(): string[] {
  if (zoneList) return zoneList;
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  let listed: string[] = [];
  try {
    listed = intl.supportedValuesOf?.("timeZone") ?? [];
  } catch {
    listed = [];
  }
  const zones = listed.length ? listed : COMMON_ZONES;
  const own = deviceTimezone();
  zoneList = zones.includes(own) ? zones : [own, ...zones];
  return zoneList;
}
export const shows = (value: string, disabled = false) => ({ systemImage: "chevron.right", title: value, disabled });
const daysText = (days: number[]) => {
  if (days.length === 7) return "Every day";
  if (days.length === 5 && WEEKDAYS.every((day) => days.includes(day))) return "Weekdays";
  return days.length ? DAYS.filter((_, index) => days.includes(index)).join(", ") : "No days";
};
export const dateText = (at: number) => {
  const date = new Date(at);
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][date.getMonth()]} ${date.getDate()}`;
};

export const inlineField = (colors: Colors) => ({ color: colors.ink2, textAlign: "right", paddingHorizontal: 0, minWidth: 120, fontSize: type.body }) as const;

export function Card({ children }: { children: ReactNode }) {
  return <Group>{Children.toArray(children)}</Group>;
}

export function FormRow({
  icon,
  label,
  value,
  readOnly = false,
  children,
}: {
  icon: IconData;
  label: string;
  value?: string;
  readOnly?: boolean;
  children?: ReactNode;
}) {
  return (
    <ListRow
      title={label}
      icon={icon}
      value={value}
      chevron={!readOnly}
      trailing={children ? <View style={{ flex: 1, alignItems: "flex-end" }}>{children}</View> : undefined}
    />
  );
}

export function Problem({ text }: { text: string }) {
  return <InlineError message={text} />;
}

export function scheduleCard({ form, colors, change }: FormContext) {
  const changeSchedule = (patch: Partial<RoutineFormState["schedule"]>) => change({ schedule: { ...form.schedule, ...patch } });
  const zones = timezones();
  return (
    <Card>
      <PullDown
        label="Repeats"
        title="Repeats"
        sections={[
          {
            title: "Every",
            items: ROUTINE_REPEAT_PRESETS.map((preset) => ({
              id: `${preset.unit}:${preset.every}`,
              title: `${preset.every} ${preset.unit}`,
              checked: form.schedule.mode === "every" && form.schedule.unit === preset.unit && form.schedule.every === preset.every,
            })),
          },
          {
            items: [
              { id: "at", title: "At a time", checked: form.schedule.mode === "at" },
              { id: "cron", title: "Advanced (cron)", checked: form.schedule.mode === "cron" },
            ],
          },
        ]}
        onSelect={(choice) => {
          if (choice === "at" || choice === "cron") changeSchedule({ mode: choice });
          else {
            const [unit, value] = choice.split(":");
            changeSchedule({ mode: "every", unit: unit === "h" ? "h" : "min", every: Number(value) });
          }
        }}
      >
        <FormRow
          icon={RepeatIcon}
          label="Repeats"
          value={form.schedule.mode === "every" ? `Every ${form.schedule.every} ${form.schedule.unit}` : form.schedule.mode === "at" ? "At a time" : "Advanced"}
        />
      </PullDown>
      {form.schedule.mode === "at" ? (
        <FormRow icon={Clock01Icon} label="Time">
          <Field
            bare
            label="Time"
            hideLabel
            placeholder="09:00"
            keyboardType="numbers-and-punctuation"
            value={form.schedule.time}
            onChangeText={(time) => changeSchedule({ time })}
            style={inlineField(colors)}
          />
        </FormRow>
      ) : null}
      {form.schedule.mode === "at" ? (
        <PullDown
          label="Days"
          title="Days"
          sections={[
            {
              items: [
                { id: "weekdays", title: "Weekdays" },
                { id: "every", title: "Every day" },
              ],
            },
            { items: DAYS.map((day, index) => ({ id: String(index), title: day, checked: form.schedule.days.includes(index) })) },
          ]}
          onSelect={(choice) => {
            if (choice === "weekdays") changeSchedule({ days: WEEKDAYS });
            else if (choice === "every") changeSchedule({ days: [0, 1, 2, 3, 4, 5, 6] });
            else {
              const day = Number(choice);
              const days = form.schedule.days.includes(day) ? form.schedule.days.filter((item) => item !== day) : [...form.schedule.days, day];
              changeSchedule({ days });
            }
          }}
        >
          <FormRow icon={Calendar01Icon} label="Days" value={daysText(form.schedule.days)} />
        </PullDown>
      ) : null}
      {form.schedule.mode === "cron" ? (
        <FormRow icon={Clock01Icon} label="Cron">
          <Field
            bare
            label="Cron"
            hideLabel
            placeholder="*/15 * * * *"
            value={form.schedule.cron}
            onChangeText={(cron) => changeSchedule({ cron })}
            style={inlineField(colors)}
          />
        </FormRow>
      ) : null}
      {zones.length ? (
        <PullDown
          label="Timezone"
          title="Timezone"
          searchable={{ placeholder: "Search timezones", emptyLabel: "No matching timezones" }}
          nativeTrigger={shows(form.schedule.timezone)}
          sections={[{ items: zones.map((zone) => ({ id: zone, title: zone, checked: zone === form.schedule.timezone })) }]}
          onSelect={(timezone) => changeSchedule({ timezone })}
        >
          <FormRow icon={Globe02Icon} label="Timezone" value={form.schedule.timezone} />
        </PullDown>
      ) : (
        <FormRow icon={Globe02Icon} label="Timezone" value={form.schedule.timezone} readOnly />
      )}
    </Card>
  );
}

export function linearCard({ form, resolved, linearOptions, change }: FormContext) {
  const changeLinear = (patch: Partial<RoutineFormState["linear"]>) => change({ linear: { ...resolved.linear, ...patch } });
  const workspaceName = linearOptions?.workspaces.find((item) => item.id === resolved.linear.workspace)?.name ?? resolved.linear.workspace;
  const team = linearOptions?.teams.find((item) => item.key === form.linear.team);
  const teamText = team ? `${team.key} · ${team.name}` : form.linear.team || "Any team";
  return (
    <Card>
      {(linearOptions?.workspaces.length ?? 0) > 1 ? (
        <PullDown
          label="Workspace"
          title="Linear workspace"
          searchable={{ placeholder: "Search workspaces", emptyLabel: "No matching workspaces" }}
          nativeTrigger={shows(workspaceName)}
          sections={[
            {
              items: (linearOptions?.workspaces ?? []).map((item) => ({
                id: item.id,
                title: item.name,
                checked: item.id === resolved.linear.workspace,
              })),
            },
          ]}
          onSelect={(workspace) => changeLinear({ workspace, team: "", label: "", state: "" })}
        >
          <FormRow icon={Link02Icon} label="Workspace" value={workspaceName} />
        </PullDown>
      ) : null}
      <PullDown
        label="When"
        title="When"
        sections={[{ items: EVENTS.map((item) => ({ id: item.id, title: item.title, checked: item.id === form.linear.event })) }]}
        onSelect={(event) => changeLinear({ event: event as RoutineLinearEvent })}
      >
        <FormRow icon={FlashIcon} label="When" value={EVENTS.find((item) => item.id === form.linear.event)?.title ?? ""} />
      </PullDown>
      {form.linear.event === "label-added" ? (
        <PullDown
          label="Label"
          title="Label"
          searchable={{ placeholder: "Search labels", emptyLabel: "No matching labels" }}
          nativeTrigger={shows(form.linear.label || "Choose")}
          sections={[{ items: (linearOptions?.labels ?? []).map((label) => ({ id: label, title: label, checked: label === form.linear.label })) }]}
          onSelect={(label) => changeLinear({ label })}
        >
          <FormRow icon={Tag01Icon} label="Label" value={form.linear.label || "Choose"} />
        </PullDown>
      ) : null}
      {form.linear.event === "state" ? (
        <PullDown
          label="State"
          title="State"
          searchable={{ placeholder: "Search states", emptyLabel: "No matching states" }}
          nativeTrigger={shows(form.linear.state || "Choose")}
          sections={[{ items: (linearOptions?.states ?? []).map((item) => ({ id: item.name, title: item.name, checked: item.name === form.linear.state })) }]}
          onSelect={(state) => changeLinear({ state })}
        >
          <FormRow icon={Exchange01Icon} label="State" value={form.linear.state || "Choose"} />
        </PullDown>
      ) : null}
      <PullDown
        label="Team"
        title="Team"
        searchable={{ placeholder: "Search teams", emptyLabel: "No matching teams" }}
        nativeTrigger={shows(teamText)}
        sections={[
          {
            items: [
              { id: ANY_TEAM, title: "Any team", checked: !form.linear.team },
              ...(linearOptions?.teams ?? []).map((item) => ({
                id: item.key,
                title: `${item.key} · ${item.name}`,
                checked: item.key === form.linear.team,
              })),
            ],
          },
        ]}
        onSelect={(key) => changeLinear({ team: key === ANY_TEAM ? "" : key, label: "", state: "" })}
      >
        <FormRow icon={UserMultipleIcon} label="Team" value={teamText} />
      </PullDown>
    </Card>
  );
}

export function WebhookAddress({ url, colors, styles, rotate }: FormContext) {
  if (!url) return null;
  return (
    <View style={{ gap: 12, paddingBottom: 12 }}>
      <Text selectable numberOfLines={2} style={[styles.code, { color: colors.ink2 }]}>
        {url}
      </Text>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <PillButton title="Copy" icon={Copy01Icon} secondary onPress={() => void Clipboard.setStringAsync(url)} style={{ flex: 1 }} />
        <PillButton title="Rotate" icon={Refresh01Icon} secondary onPress={rotate} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

export function skillCard({ form, skills, change }: FormContext) {
  const name = form.skill.name;
  const known = skills.some((skill) => skill.name === name);
  const choices = [...(name && !known ? [{ name }] : []), ...skills];
  return (
    <Card>
      {choices.length > 0 ? (
        <PullDown
          label="Skill"
          title="Skill"
          searchable={{ placeholder: "Search skills", emptyLabel: "No matching skills" }}
          nativeTrigger={shows(name ? `/${name}` : "Choose")}
          sections={[
            {
              items: choices.map((skill) => ({
                id: skill.name,
                title: `/${skill.name}`,
                subtitle: "description" in skill ? skill.description : undefined,
                checked: skill.name === name,
              })),
            },
          ]}
          onSelect={(picked) => change({ skill: { name: picked } })}
        >
          <FormRow icon={MagicWand01Icon} label="Skill" value={name ? `/${name}` : "Choose"} />
        </PullDown>
      ) : (
        <FormRow icon={MagicWand01Icon} label="Skill">
          <Field
            bare
            label="Skill"
            hideLabel
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Skill name"
            value={name}
            onChangeText={(next) => change({ skill: { name: next.trim() } })}
          />
        </FormRow>
      )}
    </Card>
  );
}

export function webhookCard(context: FormContext) {
  const { form, routine, url, colors, change } = context;
  const signed = form.webhook.signed === true || !!form.webhook.signingSecret.trim();
  return (
    <Card>
      <FormRow icon={ApiIcon} label="URL" value={url ? "" : "After you create it"} />
      {WebhookAddress(context)}
      <FormRow icon={Shield01Icon} label="Check signature">
        <RowCheckbox
          label="Check signature"
          selected={signed}
          onPress={() => change({ webhook: signed ? { signed: false, signingHeader: "", signingSecret: "" } : { ...form.webhook, signed: true } })}
        />
      </FormRow>
      {signed ? (
        <FormRow icon={Shield01Icon} label="Signing header">
          <Field
            bare
            label="Signing header"
            hideLabel
            placeholder="sentry-hook-signature"
            value={form.webhook.signingHeader}
            onChangeText={(signingHeader) => change({ webhook: { ...form.webhook, signingHeader } })}
            style={inlineField(colors)}
          />
        </FormRow>
      ) : null}
      {signed ? (
        <FormRow icon={Shield01Icon} label="Signing secret">
          <Field
            bare
            label="Signing secret"
            hideLabel
            secureTextEntry
            placeholder={routine?.trigger.kind === "webhook" && routine.trigger.signed ? "Saved" : "Required"}
            value={form.webhook.signingSecret}
            onChangeText={(signingSecret) => change({ webhook: { ...form.webhook, signingSecret } })}
            style={inlineField(colors)}
          />
        </FormRow>
      ) : null}
    </Card>
  );
}
