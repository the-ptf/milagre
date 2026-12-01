import { useState, type ReactNode } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { Add01Icon, Cancel01Icon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import {
  emptyRoutineForm,
  formFromRoutine,
  formToInput,
  formToUpdate,
  deleteWarning,
  isCommentRoutine,
  withRunIn,
  type RoutineFormField,
  type RoutineFormProblem,
  type RoutineFormState,
} from "@milagre/shared/routine-form";
import { pickerProviders } from "@milagre/shared/providers";
import { useSession } from "./session";
import { useRoutines, type RoutineWithRuns } from "./use-routines";
import { useRpc } from "./use-rpc";
import { modelsFor } from "./turn-options";
import { confirm } from "./confirm-store";
import { DetailPane } from "./detail-pane";
import { Icon } from "./icons";
import { CheckRow, CircleButton, ErrorNotice, Field, Group, PageScroll, PillButton, SectionLabel, SheetHeader, useSheetBottomInset, useStyles } from "./ui";
import { space, type } from "./design-tokens";
import { useTheme } from "./theme";
import {
  Problem,
  TRIGGERS,
  deviceTimezone,
  linearCard,
  scheduleCard,
  webhookCard,
  type FormContext,
  type Hook,
  type LinearOptions,
  type Targets,
} from "./routine-form-parts";
import { promptSection, runSection, stopSection } from "./routine-form-run";

/** Set when the editor sits in the card beside the Routines list on an iPad, instead of in its own sheet. */
export type RoutineFormPane = { width: number; onCancel: () => void; onSaved: (id: string, flow: boolean) => void; onDeleted: () => void };
type Kind = "prompt" | "flow";

const KINDS: { id: Kind; label: string; hint: string }[] = [
  { id: "prompt", label: "Single prompt", hint: "One turn on a prompt" },
  { id: "flow", label: "Flow", hint: "Steps, checks and approvals" },
];
const failureText = (failure: unknown, fallback: string) => (failure instanceof Error ? failure.message : fallback);

function formTitle(editing: boolean, created: boolean, flow: boolean) {
  if (editing && created) return flow ? "Webhook flow" : "Webhook Routine";
  if (editing) return flow ? "Flow settings" : "Edit Routine";
  return flow ? "New flow" : "New Routine";
}

function resolveForm(form: RoutineFormState, linearOptions: LinearOptions | null | undefined, currentProject: string): RoutineFormState {
  const workspace = linearOptions?.workspaces[0];
  const withWorkspace =
    form.trigger === "linear" && !form.linear.workspace && workspace ? { ...form, linear: { ...form.linear, workspace: workspace.id } } : form;
  return isCommentRoutine(form) && !withWorkspace.projectPath && currentProject ? { ...withWorkspace, projectPath: currentProject } : withWorkspace;
}

type Client = NonNullable<ReturnType<typeof useSession>["client"]>;
type Submitted = { problem: RoutineFormProblem } | { id: string; hookUrl?: string };

function currentProjectOf(targets: Targets | null | undefined, path: string | undefined) {
  const projects = targets?.projects ?? [];
  return projects.find((item) => item.path === path)?.path ?? projects[0]?.path ?? "";
}

async function submitRoutine(client: Client, routine: RoutineWithRuns | undefined, resolved: RoutineFormState, flow: boolean): Promise<Submitted | null> {
  const checked = flow ? { ...resolved, prompt: resolved.prompt.trim() || "Flow" } : resolved;
  const made = routine ? formToUpdate(checked, routine, Date.now()) : formToInput(checked, Date.now());
  if (made.field) return { problem: { field: made.field, error: made.error } };
  if (routine && "patch" in made) {
    const { prompt: _prompt, ...rest } = made.patch;
    await client.call("routines:update", [routine.id, flow ? rest : made.patch]);
    return { id: routine.id };
  }
  if (!("input" in made) || !made.input) return null;
  const input = flow ? { ...made.input, prompt: "", flow: { steps: [], publish: false } } : made.input;
  const result = await client.call<{ routine?: { id: string }; id?: string; hookUrl?: string }>("routines:create", [input]);
  return { id: result?.routine?.id ?? result?.id ?? "", hookUrl: result?.hookUrl };
}

type Submit = { title: string; loading: boolean; disabled: boolean; onPress: () => void };

function submitButton(form: RoutineFormState, state: { editing: boolean; flow: boolean; saving: boolean; blocked: boolean }, onPress: () => void): Submit {
  const { editing, flow } = state;
  const incomplete = !editing && (!form.name.trim() || (!flow && !form.prompt.trim()));
  return { title: editing ? "Save" : flow ? "Create flow" : "Create Routine", loading: state.saving, disabled: state.blocked || incomplete, onPress };
}

function paneView(pane: RoutineFormPane, title: string, closeLabel: string, onClose: () => void, submit: Submit, body: ReactNode) {
  return (
    <DetailPane width={pane.width} title={title} closeLabel={closeLabel} onClose={onClose} trailing={<PillButton {...submit} />}>
      <PageScroll style={{ flex: 1 }} contentContainerStyle={{ padding: 0, gap: 0, paddingBottom: space.xl }} automaticallyAdjustKeyboardInsets>
        {body}
      </PageScroll>
    </DetailPane>
  );
}

function askDiscard(onDiscard: () => void) {
  Alert.alert("Discard changes?", "Your changes to this Routine will not be saved.", [
    { text: "Keep editing", style: "cancel" },
    { text: "Discard", style: "destructive", onPress: onDiscard },
  ]);
}

function formTop(context: FormContext, kind: Kind, pickKind: (kind: Kind) => void, unavailable: string | null, allowed: boolean | null) {
  const { form, editing, styles, change, problemFor } = context;
  const heartbeat = form.runIn === "chat";
  return (
    <>
      {unavailable ? (
        <Text style={styles.muted}>
          {unavailable === "older" ? "Update Milagre on your computer to use Routines." : "Routines aren't available on this connection."}
        </Text>
      ) : null}
      {allowed === false ? <Text style={styles.caption}>{"Your computer can't run Routines yet. Saving this one allows it."}</Text> : null}
      <Field
        label="Name"
        hideLabel
        leading={<Icon icon={PencilEdit02Icon} tone="ink3" size={20} />}
        placeholder="Name this Routine"
        autoCapitalize="sentences"
        value={form.name}
        onChangeText={(name) => change({ name })}
        style={{ fontSize: type.callout, fontWeight: "500" }}
      />
      <Problem text={problemFor("name")} />
      {editing ? null : (
        <Group title="Each Run" role="radiogroup" inset={0}>
          {KINDS.map((item) => (
            <CheckRow key={item.id} title={item.label} subtitle={item.hint} checked={kind === item.id} onPress={() => pickKind(item.id)} />
          ))}
        </Group>
      )}
      {editing ? null : <SectionLabel>Starts</SectionLabel>}
      <View style={{ display: editing ? "none" : "flex" }}>
        <Group role="radiogroup" accessibilityLabel="Starts">
          {TRIGGERS.map((item) => {
            const selected = form.trigger === item.id;
            return (
              <CheckRow
                key={item.id}
                title={item.label}
                leading={<Icon icon={item.icon} tone="ink2" size={20} />}
                checked={selected}
                disabled={editing && !selected}
                onPress={() =>
                  change(item.id !== "schedule" && heartbeat ? { ...withRunIn(form, "worktree", context.now), trigger: item.id } : { trigger: item.id })
                }
              />
            );
          })}
        </Group>
      </View>
    </>
  );
}

function formBody(context: FormContext, top: ReactNode, error: string, remove: (() => void) | null) {
  const { form, routine, colors, styles, problemFor } = context;
  return (
    <View style={{ padding: 16, paddingTop: 8, gap: 12 }}>
      {error ? <ErrorNotice message={error} /> : null}
      {top}
      {form.trigger === "schedule" ? scheduleCard(context) : null}
      {form.trigger === "linear" ? linearCard(context) : null}
      {form.trigger === "webhook" ? webhookCard(context) : null}
      <Problem text={problemFor("trigger", "schedule", "timezone", "workspace", "label", "state", "signingSecret")} />
      {runSection(context)}
      {promptSection(context)}
      {stopSection(context)}
      {routine && remove ? (
        <View style={[styles.card, { gap: 12, marginTop: 12 }]}>
          <Text style={[styles.footnote, { color: colors.ink2 }]}>{deleteWarning(routine)}</Text>
          <PillButton title="Delete Routine" secondary destructive onPress={remove} />
        </View>
      ) : null}
    </View>
  );
}

/** The Routine editor: the /routine-form sheet (its id from the route), or the card beside the Routines list on an iPad. */
export function RoutineForm({ id: picked, pane, runIn }: { id?: string; pane?: RoutineFormPane; runIn?: RoutineFormState["runIn"] } = {}) {
  const params = useLocalSearchParams<{ id?: string; runIn?: string }>();
  const styles = useStyles();
  const { colors } = useTheme();
  const bottomInset = useSheetBottomInset();
  const session = useSession();
  const { client } = session;
  const routines = useRoutines(client);
  const [createdId, setCreatedId] = useState("");
  const id = (pane ? picked : params.id) || createdId;
  const routine: RoutineWithRuns | undefined = id ? routines.routines.find((item) => item.id === id) : undefined;
  const [now] = useState(() => Date.now());
  const startIn = runIn ?? (!pane && params.runIn === "orchestrator" ? "orchestrator" : undefined);
  const [form, setForm] = useState<RoutineFormState>(() => {
    const empty = emptyRoutineForm(deviceTimezone(), now);
    return startIn ? { ...empty, runIn: startIn } : empty;
  });
  const [loadedFor, setLoadedFor] = useState("");
  const [hookUrl, setHookUrl] = useState("");
  const [problem, setProblem] = useState<RoutineFormProblem | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [footerHeight, setFooterHeight] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [closing, setClosing] = useState(false);
  const [kind, setKind] = useState<Kind>("prompt");
  usePreventRemove(dirty && !closing, ({ repeat }) =>
    askDiscard(() => {
      setClosing(true);
      repeat();
    }),
  );
  const leave = () => {
    setClosing(true);
    setTimeout(() => router.back(), 0);
  };
  if (routine && loadedFor !== routine.id && !createdId) {
    setLoadedFor(routine.id);
    setForm(formFromRoutine(routine, deviceTimezone(), now));
  }
  const editing = !!routine;
  const flow = routine ? !!routine.flow : kind === "flow";
  const targets = useRpc<Targets>(client, "routines:targets", []).data;
  const linearOptions = useRpc<LinearOptions>(form.trigger === "linear" ? client : null, "routines:linear-options", [
    { workspace: form.linear.workspace || undefined, team: form.linear.team || undefined },
  ]).data;
  const hook = useRpc<Hook>(routine?.trigger.kind === "webhook" && client ? client : null, "routines:hook", [routine?.id ?? ""]);
  const resolved = resolveForm(form, linearOptions, currentProjectOf(targets, session.snapshot?.project.path));
  const [headerFor, setHeaderFor] = useState("");
  if (hook.data && routine && loadedFor === routine.id && headerFor !== routine.id) {
    setHeaderFor(routine.id);
    if (hook.data.signingHeader && !form.webhook.signingHeader) setForm({ ...form, webhook: { ...form.webhook, signingHeader: hook.data.signingHeader } });
  }

  const edited = () => {
    setDirty(true);
    setProblem(null);
  };
  const change = (patch: Partial<RoutineFormState>) => {
    edited();
    setForm((current) => ({ ...current, ...patch }));
  };
  const changeRunIn = (runIn: RoutineFormState["runIn"]) => {
    edited();
    setForm((current) => withRunIn(current, runIn, Date.now()));
  };
  const pickKind = (next: Kind) => {
    edited();
    setKind(next);
    if (next === "flow" && (form.runIn === "chat" || form.runIn === "orchestrator")) setForm((current) => withRunIn(current, "worktree", Date.now()));
  };
  const problemFor = (...fields: RoutineFormField[]) => (problem && fields.includes(problem.field) ? problem.error : "");
  const saved = (savedId: string) => {
    setClosing(true);
    if (pane) pane.onSaved(savedId, flow);
    else {
      leave();
      if (flow && !routine && savedId) setTimeout(() => router.push({ pathname: "/routine", params: { id: savedId, tab: "steps" } }), 400);
    }
  };

  async function save() {
    if (!client || saving) return;
    setError("");
    setSaving(true);
    try {
      const result = await submitRoutine(client, routine, resolved, flow);
      if (!result) return;
      if ("problem" in result) {
        setProblem(result.problem);
        return;
      }
      await routines.refresh();
      if (result.hookUrl) {
        setCreatedId(result.id);
        setLoadedFor(result.id);
        setHookUrl(result.hookUrl);
        setDirty(false);
      } else if (routine && !pane) leave();
      else saved(result.id);
    } catch (failure) {
      setError(failureText(failure, "Could not save this Routine."));
    } finally {
      setSaving(false);
    }
  }
  async function remove() {
    if (!client || !routine) return;
    setError("");
    try {
      if (!(await confirm(`Delete ${routine.name}?`, deleteWarning(routine), "Delete"))) return;
      await client.call("routines:delete", [routine.id]);
      setClosing(true);
      if (pane) pane.onDeleted();
      else leave();
      await routines.refresh();
    } catch (failure) {
      setError(failureText(failure, "Could not delete this Routine."));
    }
  }
  async function rotate() {
    if (!client || !routine) return;
    if (!(await confirm("Rotate the webhook URL?", "The old URL stops working at once.", "Rotate"))) return;
    try {
      const next = await client.call<{ url: string }>("routines:rotate-hook", [routine.id]);
      setHookUrl(next.url);
    } catch (failure) {
      setError(failureText(failure, "Could not rotate the URL."));
    }
  }

  const providers = pickerProviders(session.cliStatus, ...(form.provider ? [form.provider] : []));
  const context: FormContext = {
    form,
    resolved,
    routine,
    editing,
    flow,
    colors,
    styles,
    linearOptions,
    targets,
    url: hookUrl || hook.data?.url || "",
    change,
    changeRunIn,
    problemFor,
    rotate: () => void rotate(),
    models: providers.flatMap((provider) => modelsFor(provider, session.models).map((model) => ({ ...model, provider }))),
    now,
  };
  const title = formTitle(editing, !!createdId, flow);
  const body = formBody(
    context,
    formTop(context, kind, pickKind, routines.unavailable ?? null, routines.enabled),
    error,
    routine && !createdId ? () => void remove() : null,
  );
  const submit = submitButton(form, { editing, flow, saving, blocked: !client || !!routines.unavailable }, () => void save());

  if (pane)
    return paneView(
      pane,
      title,
      createdId ? "Done" : "Cancel",
      () => {
        if (createdId) pane.onSaved(createdId, flow);
        else if (dirty) askDiscard(pane.onCancel);
        else pane.onCancel();
      },
      { ...submit, title: editing ? "Save" : "Create" },
      body,
    );
  return (
    // Keep the form and its footer inside one native view. Flattening this root makes iOS treat its background as a
    <View collapsable={false} style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <PageScroll
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 0, gap: 0, paddingBottom: footerHeight }}
        scrollIndicatorInsets={{ bottom: footerHeight }}
        stickyHeaderIndices={[0]}
        automaticallyAdjustKeyboardInsets
      >
        <View style={{ backgroundColor: colors.page }}>
          <SheetHeader title={title} leading={<CircleButton label="Close" icon={Cancel01Icon} onPress={() => router.back()} />} />
        </View>
        {body}
      </PageScroll>
      <View
        onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.line,
          backgroundColor: colors.page,
          padding: 16,
          paddingBottom: bottomInset,
        }}
      >
        <PillButton {...submit} icon={editing ? undefined : Add01Icon} />
      </View>
    </View>
  );
}
