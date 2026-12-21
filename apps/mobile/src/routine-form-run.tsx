import { Text } from "react-native";
import {
  AiChat02Icon,
  BubbleChatIcon,
  Calendar01Icon,
  Flag02Icon,
  Folder01Icon,
  GitBranchIcon,
  Refresh01Icon,
  RepeatIcon,
  Shield01Icon,
  SparklesIcon,
} from "./icon-data";
import { fallbackApplies, isCommentRoutine, PROMPT_PLACEHOLDER, type RoutineFormState } from "@milagre/shared/routine-form";
import { placeholdersFor } from "@milagre/shared/routine-prompt";
import { PERMISSION_MODES } from "@milagre/shared/model-copy";
import type { ModelProvider, RoutineTrigger } from "@milagre/shared/model";
import { PlaceholderField } from "./placeholder-field";
import { Field, ListRow } from "./ui";
import { DEFAULT, modelItems, pickedModel } from "./choice-menu";
import { showChoiceSheet } from "./choice-store";
import { Card, ChoiceMenu, DAY_MS, FormRow, Problem, dateText, inlineField, type FormContext, type Targets } from "./routine-form-parts";

const ENDS_IN = [1, 3, 7, 14, 30];
const ORCHESTRATOR_RUN = { id: "orchestrator" as const, title: "Angelo task", subtitle: "It picks the Project, role and model" };
const RUN_IN: { id: RoutineFormState["runIn"]; title: string; subtitle?: string }[] = [
  { id: "worktree", title: "New Worktree" },
  { id: "project", title: "Project folder" },
  { id: "chat", title: "An existing Chat" },
  ORCHESTRATOR_RUN,
];
const COMMENT_RUN_IN: { id: RoutineFormState["runIn"]; title: string; subtitle?: string }[] = [
  { id: "worktree", title: "The issue's Chat", subtitle: "Comments go into the Chat linked to the issue" },
  ORCHESTRATOR_RUN,
];

function chatProject(chatId: string, projects: Targets["projects"]) {
  return projects.find((item) => item.chats.some((chat) => chat.chatId === chatId))?.path ?? chatId.slice(0, chatId.lastIndexOf("#"));
}

export function whereSummary({ form, targets, models, flow }: FormContext) {
  const projects = targets?.projects ?? [];
  const heartbeat = form.runIn === "chat";
  const comments = isCommentRoutine(form);
  const orchestrated = form.runIn === "orchestrator";
  const where = (comments ? COMMENT_RUN_IN : RUN_IN).find((item) => item.id === form.runIn)?.title;
  const path = heartbeat ? chatProject(form.chatId, projects) : form.projectPath;
  const project = projects.find((item) => item.path === path);
  const destination = heartbeat
    ? (project?.chats.find((item) => item.chatId === form.chatId)?.title ?? path.split("/").at(-1))
    : (project?.name ?? path.split("/").at(-1));
  const model = models.find((item) => item.id === form.model && item.provider === form.provider)?.name ?? (form.model || "Default model");
  const fallback = models.find((item) => item.id === form.fallbackModel && item.provider === form.fallbackProvider)?.name ?? form.fallbackModel;
  const mode = PERMISSION_MODES.find((item) => item.id === form.permissionMode)?.name ?? (form.permissionMode || "Default mode");
  return [
    where,
    orchestrated || comments ? "" : destination,
    flow || orchestrated ? "" : model,
    !flow && fallbackApplies(form) ? (fallback ? `Retry on ${fallback}` : "Retry on another provider") : "",
    flow ? "" : mode,
  ]
    .filter(Boolean)
    .join(" · ");
}

const effortName = (effort: string) => `${effort.charAt(0).toUpperCase()}${effort.slice(1)}`;

function whereRows({ form, targets, editing, flow, change, changeRunIn }: FormContext) {
  const projects = targets?.projects ?? [];
  const project = projects.find((item) => item.path === (form.runIn === "chat" && form.chatId ? chatProject(form.chatId, projects) : form.projectPath));
  const chat = projects.flatMap((item) => item.chats).find((item) => item.chatId === form.chatId);
  const heartbeat = form.runIn === "chat";
  const orchestrated = form.runIn === "orchestrator";
  const comments = isCommentRoutine(form);
  const choices = comments ? COMMENT_RUN_IN : RUN_IN;
  const lockedTo = (id: RoutineFormState["runIn"]) => (id === "orchestrator") !== orchestrated || (id === "chat") !== heartbeat;
  return [
    comments || orchestrated ? null : (
      <ListRow
        key="project"
        title="Project"
        icon={Folder01Icon}
        value={project?.name ?? "Choose"}
        disabled={heartbeat && editing}
        onPress={() =>
          showChoiceSheet({
            presentation: "compact",
            title: "Project",
            placeholder: "Search Projects",
            emptyLabel: "No matching Projects",
            icon: Folder01Icon,
            items: projects.map((item) => ({
              id: item.path,
              title: item.name,
              subtitle: item.path,
              keywords: item.path,
              checked: item.path === project?.path,
            })),
            onSelect: (projectPath) => change({ projectPath, chatId: "" }),
          })
        }
      />
    ),
    <ChoiceMenu
      key="runIn"
      icon={orchestrated ? AiChat02Icon : GitBranchIcon}
      label="Works in"
      title="Each Run works in"
      value={choices.find((item) => item.id === form.runIn)?.title ?? ""}
      items={choices.map((item) => ({
        id: item.id,
        title: item.title,
        ...(item.subtitle ? { subtitle: item.subtitle } : {}),
        checked: item.id === form.runIn,
        disabled: (item.id === "chat" && (form.trigger !== "schedule" || flow)) || (item.id === "orchestrator" && flow) || (editing && lockedTo(item.id)),
      }))}
      onSelect={(runIn) => changeRunIn(runIn as RoutineFormState["runIn"])}
    />,
    heartbeat ? (
      <ChoiceMenu
        key="chat"
        icon={BubbleChatIcon}
        label="Chat"
        value={chat?.title ?? "Choose"}
        search={{ placeholder: "Search Chats", emptyLabel: project ? "No Chats in this Project" : "Choose a Project first" }}
        items={(project?.chats ?? []).map((item) => ({ id: item.chatId, title: item.title, checked: item.chatId === form.chatId }))}
        onSelect={(chatId) => change({ chatId })}
      />
    ) : null,
  ];
}

function modelRows({ form, models, change }: FormContext) {
  const model = models.find((item) => item.provider === form.provider && item.id === form.model);
  const choose = (choice: string) => {
    if (choice === DEFAULT) change({ provider: "", model: "" });
    else change(pickedModel<ModelProvider>(choice));
  };
  return (
    <ChoiceMenu
      key="model"
      icon={SparklesIcon}
      label="Model"
      value={model?.name ?? (form.model || "Default")}
      search="models"
      items={[{ id: DEFAULT, title: "Default", subtitle: "Your computer's default model", checked: !form.model }, ...modelItems(models, model)]}
      onSelect={choose}
    />
  );
}

function fallbackRows({ form, models, change }: FormContext) {
  const fallbackModel = models.find((item) => item.provider === form.fallbackProvider && item.id === form.fallbackModel);
  const fallbackName = fallbackModel?.name ?? (form.fallbackModel || "Another provider");
  const fallbackEfforts = fallbackModel?.efforts ?? [];
  const choose = (choice: string) => {
    if (choice === DEFAULT) {
      change({ fallbackProvider: "", fallbackModel: "", fallbackEffort: "" });
      return;
    }
    const picked = pickedModel<ModelProvider>(choice);
    const efforts = models.find((item) => item.provider === picked.provider && item.id === picked.model)?.efforts ?? [];
    change({
      fallbackProvider: picked.provider,
      fallbackModel: picked.model,
      fallbackEffort: efforts.includes(form.fallbackEffort) ? form.fallbackEffort : "",
    });
  };
  return [
    <ChoiceMenu
      key="fallback"
      icon={Refresh01Icon}
      label="Fallback"
      title="Retry on"
      value={fallbackName}
      search="models"
      items={[
        {
          id: DEFAULT,
          title: "Another provider",
          subtitle: "When a Run fails on its model, it retries once on another installed provider",
          checked: !form.fallbackModel,
        },
        ...modelItems(models, fallbackModel),
      ]}
      onSelect={choose}
    />,
    form.fallbackModel && (fallbackEfforts.length > 0 || form.fallbackEffort) ? (
      <ChoiceMenu
        key="effort"
        icon={Refresh01Icon}
        label="Fallback effort"
        value={form.fallbackEffort ? effortName(form.fallbackEffort) : "Default"}
        items={[
          { id: DEFAULT, title: "Default", subtitle: "The model's own default", checked: !form.fallbackEffort },
          ...fallbackEfforts.map((effort) => ({ id: effort, title: effortName(effort), checked: effort === form.fallbackEffort })),
        ]}
        onSelect={(choice) => change({ fallbackEffort: choice === DEFAULT ? "" : choice })}
      />
    ) : null,
  ];
}

function modeRow({ form, change }: FormContext) {
  const mode = PERMISSION_MODES.find((item) => item.id === form.permissionMode);
  return (
    <ChoiceMenu
      key="mode"
      icon={Shield01Icon}
      label="Mode"
      title="Permissions"
      value={mode?.name ?? "Default"}
      items={[
        { id: DEFAULT, title: "Default", checked: !form.permissionMode },
        ...PERMISSION_MODES.map((item) => ({ id: item.id, title: item.name, subtitle: item.description, checked: item.id === form.permissionMode })),
      ]}
      onSelect={(choice) => change({ permissionMode: choice === DEFAULT ? "" : choice })}
    />
  );
}

export function runSection(context: FormContext) {
  const { form, flow, styles, problemFor } = context;
  return (
    <>
      {isCommentRoutine(form) && form.runIn !== "orchestrator" ? <Text style={styles.caption}>Comments go into the Chat linked to the issue.</Text> : null}
      {form.runIn === "orchestrator" ? (
        <Text style={styles.caption}>Each Run sends the prompt to Angelo as a new task. It picks the Project, role and model.</Text>
      ) : null}
      <Card>
        {whereRows(context)}
        {flow || form.runIn === "orchestrator" ? null : modelRows(context)}
        {fallbackApplies(form) && !flow ? fallbackRows(context) : null}
        {flow ? null : modeRow(context)}
      </Card>
      <Problem text={problemFor("project", "runIn", "chat")} />
    </>
  );
}

export function promptSection({ form, resolved, flow, editing, styles, change, problemFor }: FormContext) {
  if (flow)
    return (
      <Text style={[styles.caption, { paddingHorizontal: 4 }]}>
        {editing
          ? "Each step of the flow picks its own prompt, model and permissions. Edit them in the Steps tab."
          : "Each step of the flow picks its own prompt, model and permissions. Add them next, then publish to turn it on."}
      </Text>
    );
  const placeholders = placeholdersFor(
    (form.trigger === "linear"
      ? { kind: "linear", workspace: resolved.linear.workspace, event: form.linear.event }
      : form.trigger === "webhook"
        ? { kind: "webhook", hookId: "", signed: false }
        : form.trigger === "skill"
          ? { kind: "skill", name: form.skill.name }
          : { kind: "schedule", cron: "", timezone: form.schedule.timezone }) as RoutineTrigger,
  );
  return (
    <>
      <PlaceholderField
        popover
        value={form.prompt}
        onChangeText={(prompt) => change({ prompt })}
        placeholders={placeholders}
        placeholder={PROMPT_PLACEHOLDER}
      />
      <Problem text={problemFor("prompt")} />
    </>
  );
}

const stopText = (stop: RoutineFormState["stop"]) =>
  stop.kind === "never" ? "Never" : stop.kind === "runs" ? (stop.runs === 1 ? "1 Run" : `${stop.runs} Runs`) : `Ends ${dateText(stop.at)}`;

export function stopSection({ form, colors, change, problemFor }: FormContext) {
  return (
    <>
      <Card>
        <ChoiceMenu
          icon={Flag02Icon}
          label="Stop after"
          value={stopText(form.stop)}
          items={[
            { id: "never", title: "Never", checked: form.stop.kind === "never", disabled: form.runIn === "chat" },
            { id: "runs", title: "A number of Runs", checked: form.stop.kind === "runs" },
            { id: "date", title: "A date", checked: form.stop.kind === "date" },
          ]}
          onSelect={(picked) => change({ stop: { ...form.stop, kind: picked as RoutineFormState["stop"]["kind"] } })}
        />
        {form.stop.kind === "runs" ? (
          <FormRow icon={RepeatIcon} label="Runs">
            <Field
              bare
              label="Runs"
              hideLabel
              keyboardType="number-pad"
              value={String(form.stop.runs || "")}
              onChangeText={(text) => change({ stop: { ...form.stop, runs: Number(text.replace(/\D/g, "")) || 0 } })}
              style={inlineField(colors)}
            />
          </FormRow>
        ) : null}
        {form.stop.kind === "date" ? (
          <ChoiceMenu
            icon={Calendar01Icon}
            label="Ends"
            value={dateText(form.stop.at)}
            items={ENDS_IN.map((days) => ({ id: String(days), title: days === 1 ? "In 1 day" : `In ${days} days` }))}
            onSelect={(days) => change({ stop: { ...form.stop, at: Date.now() + Number(days) * DAY_MS } })}
          />
        ) : null}
      </Card>
      <Problem text={problemFor("stop")} />
    </>
  );
}
