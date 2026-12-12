import { Text, View } from "react-native";
import { Add01Icon } from "./icon-data";
import { deleteWarning, ROUTINE_FORM_STEPS, routineFormTriggerText, withRunIn, type RoutineFormStep } from "@milagre/shared/routine-form";
import { Icon } from "./icons";
import { CheckRow, ErrorNotice, Field, Group, ListRow, PillButton, SectionLabel } from "./ui";
import { radius, space, type } from "./design-tokens";
import { useTheme } from "./theme";
import { Problem, TRIGGERS, deviceTimezone, linearCard, scheduleCard, skillCard, webhookCard, WebhookAddress, type FormContext } from "./routine-form-parts";
import { promptSection, runSection, stopSection, whereSummary } from "./routine-form-run";

export type Kind = "prompt" | "flow";

const KINDS: { id: Kind; label: string; hint: string }[] = [
  { id: "prompt", label: "Single prompt", hint: "One turn on a prompt" },
  { id: "flow", label: "Flow", hint: "Steps, checks and approvals" },
];

export function RoutineStepIndicator({ step }: { step: RoutineFormStep }) {
  const { colors } = useTheme();
  const current = ROUTINE_FORM_STEPS.indexOf(step) + 1;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={step}
      accessibilityValue={{ min: 0, max: ROUTINE_FORM_STEPS.length, now: current }}
      style={{ paddingHorizontal: space.lg, paddingTop: space.xs, paddingBottom: space.xs }}
    >
      <View style={{ flexDirection: "row", gap: space.xs }}>
        {ROUTINE_FORM_STEPS.map((item, index) => (
          <View
            key={item}
            style={{ flex: 1, height: space.xs, borderRadius: radius.full, backgroundColor: index < current ? colors.ink : colors.lineStrong }}
          />
        ))}
      </View>
    </View>
  );
}

function StartStep({ context, kind, pickKind }: { context: FormContext; kind: Kind; pickKind: (kind: Kind) => void }) {
  const { form, editing, change, problemFor, colors } = context;
  const heartbeat = form.runIn === "chat";
  return (
    <>
      <Field
        label="Name"
        hideLabel
        invalid={!!problemFor("name")}
        placeholder="Name this Routine"
        autoCapitalize="sentences"
        value={form.name}
        onChangeText={(name) => change({ name })}
        style={{ backgroundColor: colors.surface, borderRadius: radius.card, fontSize: type.callout }}
      />
      <Problem text={problemFor("name")} />
      {editing ? null : (
        <Group title="Each Run" role="radiogroup" inset={0}>
          {KINDS.map((item) => (
            <CheckRow key={item.id} title={item.label} subtitle={item.hint} checked={kind === item.id} onPress={() => pickKind(item.id)} />
          ))}
        </Group>
      )}
      {!editing && (
        <>
          <SectionLabel>Starts</SectionLabel>
          <Group role="radiogroup" accessibilityLabel="Starts">
            {TRIGGERS.map((item) => (
              <CheckRow
                key={item.id}
                title={item.label}
                leading={<Icon icon={item.icon} tone="ink2" size={20} />}
                checked={form.trigger === item.id}
                onPress={() =>
                  change(item.id !== "schedule" && heartbeat ? { ...withRunIn(form, "worktree", context.now), trigger: item.id } : { trigger: item.id })
                }
              />
            ))}
          </Group>
        </>
      )}
      {form.trigger === "schedule" ? scheduleCard(context) : null}
      {form.trigger === "linear" ? linearCard(context) : null}
      {form.trigger === "webhook" ? webhookCard(context) : null}
      {form.trigger === "skill" ? skillCard(context) : null}
      <Problem text={problemFor("trigger", "schedule", "timezone", "workspace", "label", "state", "signingSecret", "skill")} />
    </>
  );
}

function ReviewStep({ context, onEdit, disabled }: { context: FormContext; onEdit: (step: RoutineFormStep) => void; disabled: boolean }) {
  const { form, flow, resolved, url } = context;
  const summary = [
    { step: "Start", detail: [form.name.trim(), flow ? "Flow" : "Single prompt", routineFormTriggerText(resolved, deviceTimezone())].join(" · ") },
    { step: "Where", detail: whereSummary(context) },
    { step: "Prompt", detail: flow ? "Set in the flow's steps" : form.prompt.trim() },
  ] as const;
  return (
    <>
      <Group>
        {summary.map(({ step, detail }) => (
          <ListRow key={step} title={step} subtitle={detail} subtitleLines={2} disabled={disabled} onPress={() => onEdit(step)} />
        ))}
      </Group>
      {url && <WebhookAddress {...context} />}
      {stopSection(context)}
    </>
  );
}

export function RoutineFormFooter({
  step,
  editing,
  flow,
  back,
  next,
  nextTitle,
  save,
  blocked,
  invalid,
  saving,
}: {
  step: RoutineFormStep;
  editing: boolean;
  flow: boolean;
  back: () => void;
  next: () => void;
  nextTitle: string;
  save: () => void;
  blocked: boolean;
  invalid: boolean;
  saving: boolean;
}) {
  const reviewing = step === "Review";
  const action = editing ? "Save" : flow ? "Create flow" : "Create Routine";
  return (
    <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space.sm }}>
      {step !== "Start" && <PillButton title="Back" secondary disabled={saving} onPress={back} />}
      <PillButton
        title={reviewing ? action : nextTitle}
        icon={reviewing && !editing ? Add01Icon : undefined}
        disabled={blocked || invalid}
        loading={reviewing && saving}
        onPress={reviewing ? save : next}
      />
    </View>
  );
}

export function RoutineFormStepContent({
  context,
  step,
  kind,
  pickKind,
  goTo,
  saving,
  unavailable,
  allowed,
  error,
  pending,
  remove,
}: {
  context: FormContext;
  step: RoutineFormStep;
  kind: Kind;
  pickKind: (kind: Kind) => void;
  goTo: (step: RoutineFormStep) => void;
  saving: boolean;
  unavailable: string | null;
  allowed: boolean | null;
  error: string;
  pending: string;
  remove: (() => void) | null;
}) {
  const { routine, styles, colors } = context;
  return (
    <View style={{ flexGrow: 1, gap: space.md }}>
      {unavailable ? (
        <Text style={styles.muted}>
          {unavailable === "older" ? "Update Milagre on your computer to use Routines." : "Routines aren't available on this connection."}
        </Text>
      ) : null}
      {allowed === false ? <Text style={styles.caption}>{"Your computer can't run Routines yet. Saving this one allows it."}</Text> : null}
      {error ? <ErrorNotice message={error} /> : null}
      {pending ? (
        <Text style={styles.muted}>{pending}</Text>
      ) : (
        <>
          {step === "Start" && <StartStep context={context} kind={kind} pickKind={pickKind} />}
          {step === "Where" && runSection(context)}
          {step === "Prompt" && promptSection(context)}
          {step === "Review" && <ReviewStep context={context} onEdit={goTo} disabled={saving} />}
          {step === "Review" && routine && remove && (
            <View style={[styles.card, { gap: space.md, marginTop: space.md }]}>
              <Text style={[styles.footnote, { color: colors.ink2 }]}>{deleteWarning(routine)}</Text>
              <PillButton title="Delete Routine" secondary destructive disabled={saving} onPress={remove} />
            </View>
          )}
        </>
      )}
    </View>
  );
}
