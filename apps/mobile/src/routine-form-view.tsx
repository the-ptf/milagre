import { useState, type ReactNode } from "react";
import { Alert, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import {
  emptyRoutineForm,
  formFromRoutine,
  formToInput,
  formToUpdate,
  deleteWarning,
  isCommentRoutine,
  ROUTINE_FORM_STEPS,
  routineStepForField,
  routineStepProblem,
  withRunIn,
  type RoutineFormField,
  type RoutineFormProblem,
  type RoutineFormState,
  type RoutineFormStep,
} from "@milagre/shared/routine-form";
import type { SkillCatalog } from "@milagre/shared/model";
import { pickerProviders } from "@milagre/shared/providers";
import { useSession } from "./session";
import { useRoutines, type RoutineWithRuns } from "./use-routines";
import { useRpc } from "./use-rpc";
import { modelsFor } from "./turn-options";
import { confirm } from "./confirm-store";
import { DetailPane } from "./detail-pane";
import { SheetHeader, useStyles } from "./ui";
import { useTheme } from "./theme";
import { deviceTimezone, type FormContext, type Hook, type LinearOptions, type Targets } from "./routine-form-parts";
import { RoutineFormFooter, RoutineFormStepContent, type Kind } from "./routine-form-steps";
import { useRoutineStepMotion } from "./routine-form-motion";
import { RoutineFormLayout } from "./routine-form-layout";

/** Set when the editor sits in the card beside the Routines list on an iPad, instead of in its own sheet. */
export type RoutineFormPane = { width: number; onCancel: () => void; onSaved: (id: string, flow: boolean) => void; onDeleted: () => void };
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

function useFormSkills(client: Client | null, form: RoutineFormState, targets: Targets | null | undefined, path: string | undefined) {
  const projectPath = currentProjectOf(targets, path);
  const skillProject = form.runIn === "orchestrator" ? null : form.projectPath || projectPath || null;
  const catalog = useRpc<SkillCatalog>(form.trigger === "skill" && client ? client : null, "skills:list", [skillProject]).data;
  return { projectPath, skills: catalog?.skills ?? [] };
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

function askDiscard(onDiscard: () => void) {
  Alert.alert("Discard changes?", "Your changes to this Routine will not be saved.", [
    { text: "Keep editing", style: "cancel" },
    { text: "Discard", style: "destructive", onPress: onDiscard },
  ]);
}

function useFormSteps(
  id: string,
  resolved: RoutineFormState,
  routine: RoutineWithRuns | undefined,
  flow: boolean,
  blocked: boolean,
  skillNames: readonly string[],
) {
  const [{ step, direction }, setPosition] = useState<{ step: RoutineFormStep; direction: "forward" | "backward" | null }>({
    step: id ? "Review" : "Start",
    direction: null,
  });
  const motion = useRoutineStepMotion();
  const [returnToReview, setReturnToReview] = useState(false);
  const validation = routineStepProblem(resolved, step, { routine, flow, skillNames });
  const adjacentStep = (offset: number) => ROUTINE_FORM_STEPS[ROUTINE_FORM_STEPS.indexOf(step) + offset] ?? step;
  const moveTo = (next: RoutineFormStep) => {
    if (next !== step) setPosition({ step: next, direction: motion.prepare(step, next) });
  };
  return {
    step,
    direction,
    animations: motion.animations,
    validation,
    nextTitle: returnToReview ? "Back to Review" : "Next",
    editStep: (next: RoutineFormStep) => {
      setReturnToReview(true);
      moveTo(next);
    },
    back: () => {
      setReturnToReview(false);
      moveTo(adjacentStep(-1));
    },
    advance: () => {
      if (!validation && !blocked) moveTo(returnToReview ? "Review" : adjacentStep(1));
    },
  };
}

function displayedProblemFor(problem: RoutineFormProblem | null, step: RoutineFormStep, name: string, validation: RoutineFormProblem | null) {
  const visible = problem ?? (step === "Start" && name.trim() && validation?.field !== "name" ? validation : null);
  return (...fields: RoutineFormField[]) => (visible && fields.includes(visible.field) ? visible.error : "");
}

function editStatus(id: string, routine: RoutineWithRuns | undefined, loading: boolean) {
  if (!id || routine) return "";
  return loading ? "Loading Routine…" : "This Routine is no longer on your computer.";
}

function RoutineFormSurface({
  pane,
  title,
  children,
  createdId,
  flow,
  dirty,
}: {
  pane?: RoutineFormPane;
  title: string;
  children: ReactNode;
  createdId: string;
  flow: boolean;
  dirty: boolean;
}) {
  const styles = useStyles();
  if (pane) {
    const close = () => {
      if (createdId) pane.onSaved(createdId, flow);
      else if (dirty) askDiscard(pane.onCancel);
      else pane.onCancel();
    };
    return (
      <DetailPane width={pane.width} title={title} closeLabel={createdId ? "Done" : "Cancel"} onClose={close}>
        {children}
      </DetailPane>
    );
  }
  return (
    // Keep the form inside one native view. Flattening this root makes iOS treat its background as the sheet's backdrop.
    <View collapsable={false} style={{ backgroundColor: styles.screen.backgroundColor }}>
      <SheetHeader title={title} />
      {children}
    </View>
  );
}

/** The Routine editor: the /routine-form sheet (its id from the route), or the card beside the Routines list on an iPad. */
export function RoutineForm({ id: picked, pane, runIn }: { id?: string; pane?: RoutineFormPane; runIn?: RoutineFormState["runIn"] } = {}) {
  const params = useLocalSearchParams<{ id?: string; runIn?: string }>();
  const styles = useStyles();
  const { colors } = useTheme();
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
  const { projectPath, skills } = useFormSkills(client, form, targets, session.snapshot?.project.path);
  const linearOptions = useRpc<LinearOptions>(form.trigger === "linear" ? client : null, "routines:linear-options", [
    { workspace: form.linear.workspace || undefined, team: form.linear.team || undefined },
  ]).data;
  const hook = useRpc<Hook>(routine?.trigger.kind === "webhook" && client ? client : null, "routines:hook", [routine?.id ?? ""]);
  const resolved = resolveForm(form, linearOptions, projectPath);
  const blocked = !client || !!routines.unavailable || saving;
  const navigation = useFormSteps(
    id,
    resolved,
    routine,
    flow,
    blocked,
    skills.map((skill) => skill.name),
  );
  const { step, validation, editStep } = navigation;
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
  const changeRunIn = (target: RoutineFormState["runIn"]) => {
    edited();
    setForm((current) => withRunIn(current, target, Date.now()));
  };
  const pickKind = (next: Kind) => {
    edited();
    setKind(next);
    if (next === "flow" && (form.runIn === "chat" || form.runIn === "orchestrator")) setForm((current) => withRunIn(current, "worktree", Date.now()));
  };
  const saved = (savedId: string) => {
    setClosing(true);
    if (pane) pane.onSaved(savedId, flow);
    else {
      leave();
      if (flow && !routine && savedId) setTimeout(() => router.push({ pathname: "/routine", params: { id: savedId, tab: "steps" } }), 400);
    }
  };

  async function save() {
    if (!client || blocked || step !== "Review" || (id && !routine)) return;
    setError("");
    setSaving(true);
    try {
      const result = await submitRoutine(client, routine, resolved, flow);
      if (!result) return;
      if ("problem" in result) {
        setProblem(result.problem);
        editStep(routineStepForField(result.problem.field));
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
    problemFor: displayedProblemFor(problem, step, form.name, validation),
    rotate: () => void rotate(),
    models: providers.flatMap((provider) => modelsFor(provider, session.models).map((model) => ({ ...model, provider }))),
    now,
  };
  const title = formTitle(editing, !!createdId, flow);
  const pending = editStatus(id, routine, routines.loading);
  return (
    <RoutineFormSurface pane={pane} title={title} createdId={createdId} flow={flow} dirty={dirty}>
      <RoutineFormLayout
        docked={!!pane}
        step={step}
        direction={navigation.direction}
        animations={navigation.animations}
        footer={
          pending ? null : (
            <RoutineFormFooter
              step={step}
              editing={editing}
              flow={flow}
              back={navigation.back}
              next={navigation.advance}
              nextTitle={navigation.nextTitle}
              save={() => void save()}
              blocked={blocked}
              invalid={!!validation}
              saving={saving}
            />
          )
        }
      >
        <RoutineFormStepContent
          context={context}
          step={step}
          kind={kind}
          pickKind={pickKind}
          goTo={editStep}
          saving={saving}
          unavailable={routines.unavailable ?? null}
          allowed={routines.enabled}
          error={error}
          pending={pending}
          remove={createdId ? null : () => void remove()}
        />
      </RoutineFormLayout>
    </RoutineFormSurface>
  );
}
