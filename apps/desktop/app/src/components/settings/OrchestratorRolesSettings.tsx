import { useState } from "react";
import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import type { OrchestratorRole, OrchestratorSettings as Settings } from "@milagre/shared/orchestrator";
import type { ModelOption } from "../../model";
import { FIELD_AREA } from "../primitives/Field";
import { Icon } from "../primitives/Icon";
import { RoleModelPicker } from "./OrchestratorRoleModel";
import { Group } from "./SettingsGroup";

type Save = (patch: Partial<Settings>) => void;

function RoleRow({ role, models, onChange }: { role: OrchestratorRole; models: ModelOption[]; onChange: (patch: Partial<OrchestratorRole>) => void }) {
  const [open, setOpen] = useState(false);
  const [instructions, setInstructions] = useState(role.instructions ?? "");
  return (
    <div data-orchestrator-role={role.id} className="grid gap-2 py-1.5 pr-2 pl-4">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="w-24 shrink-0 text-13 font-medium text-ink">{role.name}</span>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-12 text-ink-3 transition-colors hover:text-ink"
        >
          <Icon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={14} />
          Instructions
          <span className="text-ink-2">{role.instructions ? "Your own" : "Built-in"}</span>
        </button>
        <RoleModelPicker role={role} models={models} onChange={onChange} />
      </div>
      {open && (
        <textarea
          aria-label={`Instructions for ${role.name}`}
          rows={3}
          maxLength={4000}
          value={instructions}
          placeholder={`You are the ${role.name} agent. ${role.description}`}
          onChange={(event) => setInstructions(event.target.value)}
          onBlur={() => instructions !== (role.instructions ?? "") && onChange({ instructions: instructions.trim() || null })}
          className={`${FIELD_AREA} mb-1.5 mr-2 resize-y outline-none`}
        />
      )}
    </div>
  );
}

export function OrchestratorRolesSettings({ settings, models, save }: { settings: Settings; models: ModelOption[]; save: Save }) {
  return (
    <Group title="Roles and models" footer="A role with no model is off: the router never picks it.">
      {settings.roles.map((role) => (
        <RoleRow
          key={role.id}
          role={role}
          models={models}
          onChange={(patch) => save({ roles: settings.roles.map((entry) => (entry.id === role.id ? { ...entry, ...patch } : entry)) })}
        />
      ))}
    </Group>
  );
}
