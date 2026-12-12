import { useEffect, useRef, useState, type ReactNode } from "react";
import { Delete02Icon } from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useIsPresent, type Variants } from "motion/react";
import type { ModelCapabilities, ModelOption, Routine } from "@milagre/shared/model";
import { clock } from "@milagre/shared/routines";
import { ipcErrorMessage } from "@milagre/shared/result";
import {
  ROUTINE_FORM_STEPS,
  firstRunAt,
  routineStepForField,
  routineStepProblem,
  type RoutineFormState,
  type RoutineFormStep,
} from "@milagre/shared/routine-form";
import { ScrollArea } from "../primitives/ScrollArea";
import { Button } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { SectionLabel } from "../primitives/SectionLabel";
import { FieldError, PromptStep, ReviewStep, StartStep, WhereStep } from "./RoutineEditorFields";
import { useSkillNames } from "../useSkills";
import { useRoutineForm } from "./use-routine-form";
import { routineDeleteWarning, type RoutineWithRuns } from "../../lib/routines";
import { bridgeForKey } from "../../lib/computer-bridge";
import { DURATION, EASE_OUT, useMotionScale } from "../../lib/ease";

export { HookUrl } from "./RoutineEditorFields";

const stepSlide: Variants = {
  enter: (direction: number) => ({ x: direction > 0 ? "100%" : "-100%" }),
  active: { x: "0%" },
  exit: (direction: number) => ({ x: direction > 0 ? "-100%" : "100%" }),
};

function StepFields({ step, children }: { step: RoutineFormStep; children: ReactNode }) {
  const present = useIsPresent();
  return (
    <div data-routine-step={present ? step : undefined} inert={!present} aria-hidden={!present}>
      {children}
    </div>
  );
}

function Scroller({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  return embedded ? children : <ScrollArea className="min-h-0 flex-1">{children}</ScrollArea>;
}

export function RoutineEditor({
  initial,
  models,
  capabilities = null,
  defaultProjectPath,
  defaultRunIn,
  onCancel,
  onSaved,
  onCreated,
  onDeleted,
  onDirtyChange,
  leaving = null,
  error,
  embedded = false,
}: {
  initial?: RoutineWithRuns;
  models: ModelOption[];
  capabilities?: ModelCapabilities | null;
  defaultProjectPath?: string;
  defaultRunIn?: RoutineFormState["runIn"];
  onCancel: () => void;
  onSaved: () => void;
  onCreated: (routine: Routine, hookUrl?: string) => void;
  onDeleted: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  leaving?: { onDiscard: () => void; onKeep: () => void } | null;
  error?: string | null;
  embedded?: boolean;
}) {
  const form = useRoutineForm({ initial, models, capabilities, defaultProjectPath, defaultRunIn });
  const { state, editing } = form;
  const [{ step, direction }, setPosition] = useState<{ step: RoutineFormStep; direction: number }>({ step: initial ? "Review" : "Start", direction: 1 });
  const motionScale = useMotionScale();
  const [returnToReview, setReturnToReview] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const stepIndex = ROUTINE_FORM_STEPS.indexOf(step);
  const skillNames = useSkillNames(state.projectPath, state.trigger);
  const validation = routineStepProblem(state, step, { routine: initial, flow: form.flow, skillNames });
  const nameInput = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [now] = useState(() => Date.now());
  const [created, setCreated] = useState(false);
  const [asking, setAsking] = useState(false);
  const dirty = form.dirty && !created;
  const moveTo = (next: RoutineFormStep) => {
    if (next !== step) setPosition({ step: next, direction: ROUTINE_FORM_STEPS.indexOf(next) > stepIndex ? 1 : -1 });
  };

  useEffect(() => {
    if (step === "Start" && !embedded) nameInput.current?.focus();
    else heading.current?.focus();
  }, [step, embedded]);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const editStep = (next: RoutineFormStep) => {
    setReturnToReview(true);
    moveTo(next);
  };
  const advance = () => {
    if (!validation) moveTo(returnToReview ? "Review" : (ROUTINE_FORM_STEPS[stepIndex + 1] ?? step));
  };
  const save = async () => {
    if (created || form.busy || step !== "Review") return;
    const saved = await form.submit((field) => editStep(routineStepForField(field)));
    if (!saved) return;
    if (saved.kind === "created") {
      setCreated(true);
      onCreated(saved.routine, saved.hookUrl);
    } else onSaved();
  };
  const cancel = () => {
    if (dirty) setAsking(true);
    else onCancel();
  };
  const discard = leaving ?? (asking ? { onDiscard: onCancel, onKeep: () => setAsking(false) } : null);
  const title = editing ? "Edit Routine" : "New Routine";
  const remove = () => {
    if (!initial) return;
    setDeleteError("");
    bridgeForKey(initial.id)
      .deleteRoutine(initial.id)
      .then(onDeleted, (failure) => {
        setConfirming(false);
        setDeleteError(ipcErrorMessage(failure));
      });
  };
  const first = firstRunAt(state, now);

  return (
    <form
      data-routine-form
      data-routine-editor={initial?.id ?? "new"}
      aria-label={title}
      className={embedded ? "flex w-full max-w-[680px] flex-col pb-10" : "mx-auto flex h-full min-h-0 w-full max-w-[680px] flex-col px-6 pt-14 pb-6"}
      onSubmit={(event) => {
        event.preventDefault();
        if (step === "Review") void save();
        else advance();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        if (discard) discard.onKeep();
        else cancel();
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          {!embedded && <h1 className="text-22 font-semibold tracking-[-0.02em] text-ink">{title}</h1>}
          <div
            role="progressbar"
            aria-label={step}
            aria-valuemin={0}
            aria-valuemax={ROUTINE_FORM_STEPS.length}
            aria-valuenow={stepIndex + 1}
            className="flex max-w-40 gap-1"
          >
            {ROUTINE_FORM_STEPS.map((item, index) => (
              <span key={item} className={`h-1 flex-1 rounded-full ${index <= stepIndex ? "bg-ink" : "bg-line-strong"}`} />
            ))}
          </div>
          <h2 ref={heading} tabIndex={-1} className="sr-only">
            {step}
          </h2>
        </div>
        <Button variant="secondary" data-routine-cancel onClick={cancel}>
          Cancel
        </Button>
      </div>
      {discard && (
        <div
          role="alertdialog"
          aria-label="Discard changes"
          data-routine-discard
          className="mt-3 flex items-center gap-3 rounded-card border border-line px-4 py-2"
        >
          <span className="min-w-0 flex-1 text-13 text-ink">Discard your changes to this Routine?</span>
          <Button variant="secondary" size={28} data-routine-discard-keep onClick={discard.onKeep}>
            Keep editing
          </Button>
          <Button variant="danger" size={28} data-routine-discard-confirm onClick={discard.onDiscard}>
            Discard
          </Button>
        </div>
      )}
      <InlineError data-routine-top-error className="mt-3">
        {error}
      </InlineError>
      <InlineError data-routine-top-error className="mt-3">
        {form.topError}
      </InlineError>

      <Scroller embedded={embedded}>
        <div className="relative mt-4 overflow-x-clip">
          <AnimatePresence initial={false} mode="popLayout" custom={direction}>
            <motion.div
              key={step}
              custom={direction}
              variants={stepSlide}
              initial={motionScale ? "enter" : false}
              animate="active"
              exit={motionScale ? "exit" : undefined}
              transition={{ duration: DURATION.slow * motionScale, ease: EASE_OUT }}
            >
              <StepFields step={step}>
                {step === "Start" && (
                  <StartStep
                    form={form}
                    initial={initial}
                    nameInput={nameInput}
                    problem={state.name.trim() && validation?.field !== "name" ? validation?.error : undefined}
                  />
                )}
                {step === "Where" && <WhereStep form={form} models={models} />}
                {step === "Prompt" && <PromptStep form={form} />}
                {step === "Review" && <ReviewStep form={form} onEdit={editStep} disabled={form.busy || created} />}
              </StepFields>
            </motion.div>
          </AnimatePresence>
        </div>
        {step === "Review" && !editing && !form.flow && (
          <section data-routine-runs-placeholder className="mt-8 space-y-1.5">
            <SectionLabel>Runs</SectionLabel>
            <p className="text-12 text-ink-3">
              Runs show here once the Routine is created.
              {state.trigger === "schedule" && first !== null ? ` The first one starts at ${clock(first)}.` : ""}
            </p>
          </section>
        )}
        {step === "Review" && initial && (
          <div data-routine-delete className="mt-8 flex min-h-12 items-center gap-3 rounded-card border border-line px-4 py-2">
            <span className="min-w-0 flex-1 text-12 text-ink-2">
              {confirming ? `Delete ${initial.name}? ${routineDeleteWarning(initial)}` : routineDeleteWarning(initial)}
            </span>
            {confirming ? (
              <>
                <Button variant="secondary" size={28} onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
                <Button variant="danger" size={28} data-routine-delete-confirm onClick={remove}>
                  Delete
                </Button>
              </>
            ) : (
              <Button variant="danger-ghost" size={28} data-routine-delete-start onClick={() => setConfirming(true)}>
                <Icon icon={Delete02Icon} size={14} />
                Delete Routine
              </Button>
            )}
          </div>
        )}
        <FieldError text={deleteError} />
      </Scroller>
      <div className="sticky bottom-0 mt-4 flex shrink-0 justify-end gap-2">
        {step !== "Start" && (
          <Button
            variant="secondary"
            shape="pill"
            disabled={form.busy || created}
            data-routine-back-step
            onClick={() => {
              setReturnToReview(false);
              moveTo(ROUTINE_FORM_STEPS[stepIndex - 1] ?? step);
            }}
          >
            Back
          </Button>
        )}
        {step === "Review" ? (
          <Button type="submit" shape="pill" data-routine-save disabled={form.busy || created}>
            {form.busy ? "Saving…" : created ? "Created" : editing ? "Save" : form.flow ? "Create flow" : "Create Routine"}
          </Button>
        ) : (
          <Button shape="pill" data-routine-next disabled={!!validation} onClick={advance}>
            {returnToReview ? "Back to Review" : "Next"}
          </Button>
        )}
      </div>
    </form>
  );
}
