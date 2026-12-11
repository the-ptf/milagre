import { HugeiconsIcon } from "@hugeicons/react";
import type { ReactNode, Ref } from "react";
import {
  ApiIcon,
  ArrowRight01Icon,
  Clock01Icon,
  Copy01Icon,
  MagicWand01Icon,
  RefreshIcon,
  SecurityCheckIcon,
  SparklesIcon,
  SplitIcon,
  Tag01Icon,
  TextIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import type { ModelOption } from "@milagre/shared/model";
import { computerOfKey } from "@milagre/shared/chat-scopes";
import { PROMPT_PLACEHOLDER, ROUTINE_REPEAT_PRESETS, type RoutineFormState, type RoutineFormStep } from "@milagre/shared/routine-form";
import { Select } from "../primitives/Select";
import { Button } from "../primitives/Button";
import { Checkbox } from "../primitives/Checkbox";
import { FIELD_LABEL, fieldClass } from "../primitives/Field";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { PlaceholderTextarea } from "./PlaceholderTextarea";
import { Chip, PopoverChip, Segmented } from "./RoutineChips";
import { useSkills } from "../useSkills";
import { timezones, type RoutineFormApi } from "./use-routine-form";
import { routineIcon } from "./routine-icon";
import type { RoutineWithRuns } from "../../lib/routines";
import { useCopied } from "../../lib/use-copied";

const FIELD = fieldClass();
const FIELD_32 = fieldClass({ size: 32 });
const labelClass = `block ${FIELD_LABEL}`;
const DAYS = ["S", "M", "T", "W", "T", "F", "S"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_MS = 864e5;
const DEFAULT_SIGNATURE_HEADER = "sentry-hook-signature";

function dateValue(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function dateAt(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59).getTime() : null;
}

export function FieldError({ text }: { text?: string }) {
  return (
    <InlineError size={12} data-routine-error>
      {text}
    </InlineError>
  );
}

function Labeled({ label, error, children, className = "" }: { label: string; error?: string; children: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 space-y-1.5 ${className}`}>
      <span className={labelClass}>{label}</span>
      {children}
      <FieldError text={error} />
    </div>
  );
}

function SchedulePanel({ form }: { form: RoutineFormApi }) {
  const { state, update, errors } = form;
  const schedule = state.schedule;
  const set = (patch: Partial<RoutineFormState["schedule"]>) => update({ schedule: { ...schedule, ...patch } });
  const timezone = (
    <Labeled label="Timezone" error={errors.timezone}>
      <Select
        label="Timezone"
        value={schedule.timezone}
        options={timezones(schedule.timezone).map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }))}
        searchable
        onChange={(next) => set({ timezone: next })}
        triggerClassName="w-full"
        width={260}
      />
    </Labeled>
  );
  return (
    <>
      <Segmented<RoutineFormState["schedule"]["mode"]>
        label="Runs"
        value={schedule.mode}
        options={[
          { value: "every", label: "Every" },
          { value: "at", label: "At a time" },
          { value: "cron", label: "Cron" },
        ]}
        onChange={(mode) => set({ mode })}
      />
      {schedule.mode === "every" && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1">
            {ROUTINE_REPEAT_PRESETS.map(({ unit, every }) => {
              const selected = schedule.unit === unit && schedule.every === every;
              return (
                <Button
                  key={`${unit}:${every}`}
                  size={24}
                  shape="pill"
                  variant={selected ? "primary" : "secondary"}
                  aria-pressed={selected}
                  onClick={() => set({ unit, every })}
                >
                  {every} {unit}
                </Button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <Select<string>
              label="Every"
              value={String(schedule.every)}
              options={(schedule.unit === "h" ? form.every.hours : form.every.minutes).map((value) => ({ value: String(value), label: String(value) }))}
              onChange={(every) => set({ every: Number(every) })}
              triggerClassName="w-[84px]"
              width={120}
            />
            <Select<"min" | "h">
              label="Unit"
              value={schedule.unit}
              options={[
                { value: "min", label: "minutes" },
                { value: "h", label: "hours" },
              ]}
              onChange={(unit) => {
                const steps = (unit === "h" ? form.every.hours : form.every.minutes) as readonly number[];
                const every = steps.includes(schedule.every) ? schedule.every : (steps.findLast((step) => step <= schedule.every) ?? steps[0]!);
                set({ unit, every });
              }}
              triggerClassName="flex-1"
              width={160}
            />
          </div>
          <FieldError text={errors.schedule} />
        </div>
      )}
      {schedule.mode === "at" && (
        <>
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <input
                type="time"
                aria-label="Time"
                className={`${FIELD_32} max-w-[104px]`}
                value={schedule.time}
                onChange={(event) => set({ time: event.target.value })}
              />
              <div className="flex gap-1">
                {DAYS.map((day, index) => {
                  const on = schedule.days.includes(index);
                  return (
                    <button
                      key={DAY_NAMES[index]}
                      type="button"
                      aria-label={DAY_NAMES[index]}
                      aria-pressed={on}
                      onClick={() => set({ days: on ? schedule.days.filter((entry) => entry !== index) : [...schedule.days, index] })}
                      className={`size-7 rounded-control text-12 font-medium transition-colors duration-fast ${on ? "bg-ink text-on-ink" : "border border-line-strong bg-surface text-ink-2 hover:bg-hover"}`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>
            <FieldError text={errors.schedule} />
          </div>
          {timezone}
        </>
      )}
      {schedule.mode === "cron" && (
        <>
          <div className="space-y-1.5">
            <input
              aria-label="Cron"
              aria-invalid={Boolean(errors.schedule)}
              className={`${FIELD} font-mono`}
              placeholder="30 8 * * 1-5"
              value={schedule.cron}
              onChange={(event) => set({ cron: event.target.value })}
            />
            <FieldError text={errors.schedule} />
          </div>
          {timezone}
        </>
      )}
    </>
  );
}

function RunNote({ form }: { form: RoutineFormApi }) {
  if (form.comment)
    return (
      <p data-routine-comment-note className="mt-3 text-12 text-ink-2">
        Comments go into the Chat linked to the issue.
      </p>
    );
  if (!form.orchestrated) return null;
  return (
    <p data-routine-orchestrator-note className="mt-3 text-12 text-ink-2">
      Each Run sends the prompt to Angelo as a new task. It picks the Project, role and model, as it does for your own messages.
    </p>
  );
}

function SkillRows({ form }: { form: RoutineFormApi }) {
  const { state, update } = form;
  const { skills, loading } = useSkills(state.projectPath || null, true);
  const names = skills.map((skill) => skill.name);
  const value = state.skill.name;
  const choices = [...(value && !names.includes(value) ? [value] : []), ...names];
  const setName = (name: string) => update({ skill: { name } });
  return (
    <div data-routine-skill className="space-y-2">
      {choices.length > 0 ? (
        <Select
          label="Skill"
          value={value}
          options={choices.map((name) => ({
            value: name,
            label: `/${name}`,
            description: skills.find((skill) => skill.name === name)?.description,
          }))}
          onChange={setName}
          triggerClassName="w-full"
        />
      ) : (
        <input
          aria-label="Skill"
          placeholder={loading ? "Loading skills…" : "Skill name"}
          className={FIELD}
          value={value}
          onChange={(event) => setName(event.target.value.trim())}
        />
      )}
      <p className="text-12 text-ink-2">Starts when a Chat in this Project uses /{value || "skill"}.</p>
    </div>
  );
}

function WherePanel({ form }: { form: RoutineFormApi }) {
  const { state, update, errors, options, heartbeat, targets, orchestrated, commentTrigger } = form;
  return (
    <>
      {!orchestrated && !commentTrigger && (
        <Labeled label="Project" error={errors.project}>
          <Select
            label="Project"
            value={state.projectPath}
            options={options.project.length ? options.project : [{ value: "", label: targets ? "No Projects" : "Loading…", disabled: true }]}
            onChange={(projectPath) => update({ projectPath, chatId: "" })}
            triggerClassName="w-full"
            width={260}
          />
        </Labeled>
      )}
      <Labeled label="Each Run" error={errors.runIn}>
        <Select<RoutineFormState["runIn"]>
          label="Each Run"
          value={state.runIn}
          options={options.runIn}
          onChange={form.setRunIn}
          triggerClassName="w-full"
          width={280}
        />
      </Labeled>
      {heartbeat && (
        <Labeled label="Chat" error={errors.chat}>
          <Select
            label="Chat"
            value={state.chatId}
            options={options.chat.length ? options.chat : [{ value: "", label: "No Chats", disabled: true }]}
            onChange={(chatId) => update({ chatId })}
            triggerClassName="w-full"
            width={280}
          />
        </Labeled>
      )}
    </>
  );
}

function LinearRows({ form }: { form: RoutineFormApi }) {
  const { state, update, errors, linear, options } = form;
  const listOrInput = (kind: "label" | "state") => {
    const choices = kind === "label" ? (linear?.labels ?? []) : (linear?.states ?? []).map((entry) => entry.name);
    const value = kind === "label" ? state.linear.label : state.linear.state;
    const set = (next: string) => update({ linear: { ...state.linear, [kind]: next } });
    const title = kind === "label" ? "Label" : "State";
    return choices.length > 0 ? (
      <Select
        label={title}
        value={value}
        options={[...(value && !choices.includes(value) ? [value] : []), ...choices].map((choice) => ({ value: choice, label: choice }))}
        onChange={set}
        triggerClassName="w-full"
      />
    ) : (
      <input
        aria-label={title}
        aria-invalid={Boolean(errors[kind])}
        className={FIELD_32}
        placeholder={kind === "label" ? "agent" : "Todo"}
        value={value}
        onChange={(event) => set(event.target.value)}
      />
    );
  };
  return (
    <div data-routine-linear className="space-y-2">
      <LinearComputer form={form} />
      <div className="flex gap-2">
        <Labeled label="When" className="flex-1">
          <Select
            label="When"
            value={state.linear.event}
            options={options.linearWhen}
            onChange={(event) => update({ linear: { ...state.linear, event } })}
            triggerClassName="w-full"
            width={200}
          />
        </Labeled>
        {state.linear.event === "label-added" && (
          <Labeled label="Label" error={errors.label} className="flex-1">
            {listOrInput("label")}
          </Labeled>
        )}
        {state.linear.event === "state" && (
          <Labeled label="State" error={errors.state} className="flex-1">
            {listOrInput("state")}
          </Labeled>
        )}
        <Labeled label="Team" className="flex-1">
          <Select
            label="Team"
            value={state.linear.team}
            options={[
              { value: "", label: "Any team" },
              ...(state.linear.team && !linear?.teams.some((entry) => entry.key === state.linear.team)
                ? [{ value: state.linear.team, label: state.linear.team }]
                : []),
              ...(linear?.teams ?? []).map((entry) => ({ value: entry.key, label: `${entry.key} · ${entry.name}` })),
            ]}
            onChange={(next) => update({ linear: { ...state.linear, team: next, label: "", state: "" } })}
            triggerClassName="w-full"
            width={240}
          />
        </Labeled>
      </div>
      {(linear?.workspaces.length ?? 0) > 1 && (
        <Labeled label="Workspace" error={errors.workspace}>
          <Select
            label="Workspace"
            value={state.linear.workspace}
            options={(linear?.workspaces ?? []).map((entry) => ({ value: entry.id, label: entry.name }))}
            onChange={(next) => update({ linear: { ...state.linear, workspace: next, team: "", label: "", state: "" } })}
            triggerClassName="w-[168px]"
          />
        </Labeled>
      )}
      {(errors.workspace && (linear?.workspaces.length ?? 0) <= 1) || linear?.error ? <FieldError text={linear?.error ?? errors.workspace} /> : null}
    </div>
  );
}

function LinearComputer({ form }: { form: RoutineFormApi }) {
  if (form.editing || form.orchestrated) return null;
  const projectsByComputer = new Map<string, { path: string; label: string }>();
  for (const project of form.options.project) {
    const computer = computerOfKey(project.value);
    if (project.group && !projectsByComputer.has(computer)) projectsByComputer.set(computer, { path: project.value, label: project.group });
  }
  const computer = computerOfKey(form.state.projectPath);
  if (!projectsByComputer.size || (projectsByComputer.size === 1 && projectsByComputer.has(computer))) return null;
  return (
    <Labeled label="Computer">
      <Select
        label="Computer"
        value={computer}
        options={Array.from(projectsByComputer, ([value, project]) => ({ value, label: project.label }))}
        onChange={(value) => {
          const project = projectsByComputer.get(value);
          if (project) form.update({ projectPath: project.path, chatId: "" });
        }}
        triggerClassName="w-full"
      />
    </Labeled>
  );
}

export function HookUrl({ url, form, editing }: { url: string | null; form?: RoutineFormApi; editing: boolean }) {
  const { copied, copy } = useCopied(url ?? "");
  const shownCopied = form ? form.copied : copied;
  return (
    <div data-routine-hook className="space-y-2 rounded-card border border-line bg-field px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-12 text-ink" title={url ?? undefined}>
          {url ?? (!editing ? "The URL appears after you create the Routine." : "Reading the URL…")}
        </span>
        {url && (
          <Button variant="secondary" size={28} data-routine-hook-copy onClick={() => (form ? form.copy(url) : copy())}>
            <Icon icon={shownCopied ? Tick02Icon : Copy01Icon} size={14} />
            {shownCopied ? "Copied" : "Copy"}
          </Button>
        )}
        {url && editing && form && !form.rotating && (
          <Button variant="secondary" size={28} data-routine-hook-rotate onClick={() => form.setRotating(true)}>
            <Icon icon={RefreshIcon} size={14} />
            Rotate
          </Button>
        )}
      </div>
      {form?.rotating && (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-12 text-ink">The old URL stops working at once.</span>
          <Button variant="secondary" size={28} onClick={() => form.setRotating(false)}>
            Cancel
          </Button>
          <Button variant="danger" size={28} data-routine-hook-rotate-confirm onClick={() => void form.rotate()}>
            Rotate
          </Button>
        </div>
      )}
    </div>
  );
}

function WebhookRows({ form, initial }: { form: RoutineFormApi; initial?: RoutineWithRuns }) {
  const { state, update, errors, hook, editing } = form;
  return (
    <div data-routine-webhook className="space-y-2">
      <HookUrl url={hook?.url ?? null} form={form} editing={editing} />
      <div className="flex gap-2">
        <Labeled label="Signature header (optional)" className="flex-1">
          <input
            aria-label="Signature header"
            className={FIELD}
            placeholder={DEFAULT_SIGNATURE_HEADER}
            value={state.webhook.signingHeader}
            onChange={(event) => update({ webhook: { ...state.webhook, signingHeader: event.target.value } })}
          />
        </Labeled>
        <Labeled label="Signing secret (optional)" error={errors.signingSecret} className="flex-1">
          <input
            type="password"
            aria-label="Signing secret"
            autoComplete="off"
            aria-invalid={Boolean(errors.signingSecret)}
            className={FIELD}
            placeholder={state.webhook.signed ? "Kept; type to replace" : "HMAC SHA-256 secret"}
            value={state.webhook.signingSecret}
            onChange={(event) => update({ webhook: { ...state.webhook, signingSecret: event.target.value } })}
          />
        </Labeled>
      </div>
      {initial?.trigger.kind === "webhook" && initial.trigger.signed && (
        <label className="flex items-center gap-2 text-12 text-ink-2">
          <Checkbox
            checked={state.webhook.signed}
            onCheckedChange={(checked) => update({ webhook: { ...state.webhook, signed: checked === true, signingSecret: "" } })}
          />
          Check the signature
        </label>
      )}
    </div>
  );
}

export function StartStep({
  form,
  initial,
  nameInput,
  problem,
}: {
  form: RoutineFormApi;
  initial?: RoutineWithRuns;
  nameInput: Ref<HTMLInputElement>;
  problem?: string;
}) {
  const { state, update, errors, editing } = form;
  const triggerIcon = initial
    ? routineIcon(initial)
    : state.trigger === "linear"
      ? Tag01Icon
      : state.trigger === "webhook"
        ? ApiIcon
        : state.trigger === "skill"
          ? MagicWand01Icon
          : Clock01Icon;
  return (
    <div className="space-y-3">
      <input
        ref={nameInput}
        aria-label="Name"
        placeholder="Name this Routine"
        className={`h-10 w-full min-w-0 rounded-card border bg-surface px-3 text-14 text-ink outline-none transition-colors duration-fast placeholder:font-medium placeholder:text-ink-3 ${errors.name ? "border-red" : "border-line-strong"}`}
        value={state.name}
        onChange={(event) => update({ name: event.target.value })}
      />
      <FieldError text={errors.name} />
      {!editing && (
        <div className="mt-5 space-y-1.5">
          <span className={labelClass}>Runs</span>
          <Segmented<"prompt" | "flow">
            label="Runs"
            size="large"
            value={form.flow ? "flow" : "prompt"}
            options={[
              { value: "prompt", label: "Single prompt", icon: TextIcon },
              { value: "flow", label: "Flow", icon: SplitIcon },
            ]}
            onChange={(kind) => form.setFlow(kind === "flow")}
          />
        </div>
      )}
      {!editing && (
        <div className="mt-4 space-y-1.5">
          <span className={labelClass}>Starts</span>
          <Segmented<RoutineFormState["trigger"]>
            label="Starts"
            size="large"
            value={state.trigger}
            options={[
              { value: "schedule", label: "On a schedule", icon: Clock01Icon },
              { value: "linear", label: "Linear event", icon: Tag01Icon },
              { value: "webhook", label: "Webhook", icon: ApiIcon },
              { value: "skill", label: "Skill", icon: MagicWand01Icon },
            ]}
            onChange={form.setTrigger}
          />
          <FieldError text={errors.trigger} />
        </div>
      )}

      {state.trigger === "schedule" ? (
        <PopoverChip label="Schedule" icon={triggerIcon} text={form.triggerText} invalid={Boolean(errors.schedule || errors.timezone || problem)} width={340}>
          <SchedulePanel form={form} />
        </PopoverChip>
      ) : (
        <Chip icon={triggerIcon} data-routine-chip="trigger">
          {form.triggerText}
        </Chip>
      )}
      {state.trigger === "linear" && <LinearRows form={form} />}
      {state.trigger === "webhook" && <WebhookRows form={form} initial={initial} />}
      {state.trigger === "skill" && <SkillRows form={form} />}
      <FieldError text={errors.schedule || errors.timezone || errors.skill || problem} />
    </div>
  );
}

export function WhereStep({ form, models }: { form: RoutineFormApi; models: ModelOption[] }) {
  const { state, update, errors } = form;
  const modelIcon = <Icon icon={SparklesIcon} size={14} className="shrink-0" />;
  const fallbackIcon = <HugeiconsIcon icon={RefreshIcon} size={14} className="shrink-0" />;
  const modeIcon = <Icon icon={SecurityCheckIcon} size={14} className="shrink-0" />;
  return (
    <div className="space-y-3">
      <WherePanel form={form} />
      <RunNote form={form} />
      <div data-routine-chips className="flex flex-wrap items-center gap-2">
        {!form.orchestrated && (
          <Select
            label="Model"
            variant="chip"
            leading={modelIcon}
            value={state.model}
            options={form.options.model}
            onChange={(model) => update({ model, provider: models.find((entry) => entry.id === model)?.provider ?? "" })}
            width={260}
          />
        )}
        {form.fallback && (
          <Select
            label="Fallback"
            variant="chip"
            leading={fallbackIcon}
            value={form.fallbackValue}
            options={form.options.fallback}
            onChange={form.setFallback}
            width={300}
          />
        )}
        {form.fallback && state.fallbackModel && form.options.fallbackEffort && (
          <Select
            label="Fallback effort"
            variant="chip"
            leading={fallbackIcon}
            value={state.fallbackEffort}
            options={form.options.fallbackEffort}
            onChange={(fallbackEffort) => update({ fallbackEffort })}
            width={200}
          />
        )}
        <Select
          label="Mode"
          variant="chip"
          leading={modeIcon}
          value={state.permissionMode}
          options={form.options.mode}
          onChange={(permissionMode) => update({ permissionMode })}
          width={320}
        />
      </div>
      <FieldError text={errors.project || errors.runIn || errors.chat} />
    </div>
  );
}

export function PromptStep({ form }: { form: RoutineFormApi }) {
  const { state, update, errors } = form;
  if (form.flow) {
    return (
      <p data-routine-flow-note className="text-12 text-ink-2">
        {form.editing
          ? "Each step of the flow picks its own prompt, model and permissions. Edit them in the Steps tab."
          : "Each step of the flow picks its own prompt, model and permissions. Add them next, then publish to turn it on."}
      </p>
    );
  }
  return (
    <div className="space-y-1.5">
      <PlaceholderTextarea
        label="Prompt"
        value={state.prompt}
        onChange={(prompt) => update({ prompt })}
        placeholders={form.placeholders}
        invalid={Boolean(errors.prompt)}
        placeholder={PROMPT_PLACEHOLDER}
        rows={5}
      />
      <FieldError text={errors.prompt} />
    </div>
  );
}

export function ReviewStep({ form, onEdit, disabled }: { form: RoutineFormApi; onEdit: (step: RoutineFormStep) => void; disabled: boolean }) {
  const { state } = form;
  const setting = (options: { value: string; label: string }[], value: string) => options.find((option) => option.value === value)?.label ?? value;
  const where = [
    form.whereText,
    form.orchestrated ? "" : setting(form.options.model, state.model),
    form.fallback ? setting(form.options.fallback, form.fallbackValue) : "",
    setting(form.options.mode, state.permissionMode),
  ]
    .filter(Boolean)
    .join(" · ");
  const summary = [
    { step: "Start", detail: [state.name.trim(), form.flow ? "Flow" : "Single prompt", form.triggerText].join(" · ") },
    { step: "Where", detail: where },
    { step: "Prompt", detail: form.flow ? "Set in the flow's steps" : state.prompt.trim() },
  ] as const;
  return (
    <div className="space-y-3">
      <div className="space-y-1 rounded-card border border-line p-1">
        {summary.map(({ step, detail }) => (
          <Button
            key={step}
            data-routine-review={step}
            variant="ghost"
            className="h-auto min-h-10 w-full justify-between px-2 py-1.5 text-left"
            disabled={disabled}
            onClick={() => onEdit(step)}
          >
            <span className="min-w-0 space-y-0.5">
              <span className="block text-13">{step}</span>
              <span className="line-clamp-2 whitespace-normal text-12 font-normal text-ink-2">{detail}</span>
            </span>
            <Icon icon={ArrowRight01Icon} size={14} className="shrink-0" />
          </Button>
        ))}
      </div>
      {state.trigger === "webhook" && form.editing && <HookUrl url={form.hook?.url ?? null} form={form} editing />}
      <StopFields form={form} />
    </div>
  );
}

function StopFields({ form }: { form: RoutineFormApi }) {
  const { state, update, errors } = form;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className={labelClass}>Stop after</span>
        <Select<RoutineFormState["stop"]["kind"]>
          label="Stop after"
          value={state.stop.kind}
          options={form.options.stop}
          onChange={(kind) => update({ stop: { ...state.stop, kind } })}
          triggerClassName="w-[200px]"
          width={220}
        />
        {state.stop.kind === "runs" && (
          <input
            type="number"
            aria-label="Runs"
            min={1}
            max={1000}
            className={`${FIELD_32} max-w-[90px]`}
            value={state.stop.runs}
            onChange={(event) => update({ stop: { ...state.stop, runs: Number(event.target.value) } })}
          />
        )}
        {state.stop.kind === "date" && (
          <input
            type="date"
            aria-label="Stop date"
            className={`${FIELD_32} max-w-[160px]`}
            min={dateValue(form.openedAt + DAY_MS)}
            max={dateValue(form.openedAt + 30 * DAY_MS)}
            value={dateValue(state.stop.at)}
            onChange={(event) => {
              const at = dateAt(event.target.value);
              if (at !== null) update({ stop: { ...state.stop, at: Math.min(at, form.openedAt + 30 * DAY_MS - 60_000) } });
            }}
          />
        )}
      </div>
      <FieldError text={errors.stop} />
    </div>
  );
}
