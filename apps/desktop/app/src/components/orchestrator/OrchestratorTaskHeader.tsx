import { useRef, useState } from "react";
import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  Delete02Icon,
  MoreHorizontalIcon,
  PanelLeftOpenIcon,
  ShuffleIcon,
  StopCircleIcon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";
import { activeRoles, roleById, type OrchestratorTask } from "@milagre/shared/orchestrator";
import { bridgeForKey } from "../../lib/computer-bridge";
import { routeReason, taskChatKey, taskScope, taskSession } from "../../lib/orchestrator-board";
import { useScopeStates } from "../../lib/sidebar-scopes";
import { useOrchestratorNames } from "../../lib/orchestrator-names";
import { deleteTask, followTask, rerouteTask, showTaskInSidebar, useOrchestrator } from "../../lib/orchestrator-store";
import { IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { MenuLabel, MenuRow, MenuSeparator, Popover } from "../primitives/Popover";
import { Mascot } from "./Mascot";
import { ModelLabel, ProjectIcon } from "./TaskCards";

function RerouteRows({ task, onPick }: { task: OrchestratorTask; onPick: (change: { projectPath?: string; role?: string }) => void }) {
  const { settings } = useOrchestrator();
  const { projects } = useOrchestratorNames();
  return (
    <>
      <MenuRow icon={ShuffleIcon} title="Route it again" onClick={() => onPick({})} />
      <MenuSeparator />
      <MenuLabel>Project</MenuLabel>
      {projects.map((project) => (
        <MenuRow
          key={project.path}
          role="menuitemradio"
          checked={project.path === task.projectPath}
          title={project.name}
          onClick={() => onPick({ projectPath: project.path })}
        />
      ))}
      <MenuSeparator />
      <MenuLabel>Role</MenuLabel>
      {activeRoles(settings.roles).map((role) => (
        <MenuRow key={role.id} role="menuitemradio" checked={role.id === task.role} title={role.name} onClick={() => onPick({ role: role.id })} />
      ))}
    </>
  );
}

function TaskMenu({
  task,
  chatKey,
  running,
  inSidebar,
  onClose,
}: {
  task: OrchestratorTask;
  chatKey: string;
  running: boolean;
  inSidebar: boolean;
  onClose: () => void;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [rerouting, setRerouting] = useState(false);
  const toggle = () => {
    setRerouting(false);
    setOpen((value) => !value);
  };
  const run = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  const reroute = (change: { projectPath?: string; role?: string }) => {
    setOpen(false);
    followTask(task.id, taskChatKey(task));
    onClose();
    void rerouteTask(task.id, change);
  };
  return (
    <>
      <IconButton
        ref={anchor}
        label="Task actions"
        icon={MoreHorizontalIcon}
        side="bottom"
        aria-expanded={open}
        aria-haspopup="menu"
        data-orchestrator-task-menu
        onClick={toggle}
      />
      {open && (
        <Popover anchor={anchor} width={240} label={rerouting ? "Re-route" : "Task actions"} onClose={() => setOpen(false)}>
          {rerouting ? (
            <>
              <MenuRow icon={ArrowLeft01Icon} title="Re-route" onClick={() => setRerouting(false)} />
              <MenuSeparator />
              <RerouteRows task={task} onPick={reroute} />
            </>
          ) : (
            <>
              {running && (
                <MenuRow icon={StopCircleIcon} title="Stop" data-task-action="stop" onClick={run(() => void bridgeForKey(chatKey).interruptAgent(chatKey))} />
              )}
              <MenuRow
                icon={ShuffleIcon}
                title="Re-route"
                data-task-action="reroute"
                aria-haspopup="menu"
                trailing={<Icon icon={ArrowRight01Icon} size={14} className="shrink-0 text-ink-3" />}
                onClick={() => setRerouting(true)}
              />
              <MenuRow
                icon={inSidebar ? Undo02Icon : PanelLeftOpenIcon}
                title={inSidebar ? "Take it out of the sidebar" : "Move to sidebar"}
                data-task-action="sidebar"
                onClick={run(() => void showTaskInSidebar(task.id, !inSidebar))}
              />
              <MenuSeparator />
              <MenuRow
                icon={Delete02Icon}
                title="Delete task"
                data-task-action="delete"
                onClick={run(() => {
                  onClose();
                  void deleteTask(task.id);
                })}
              />
            </>
          )}
        </Popover>
      )}
    </>
  );
}

export function OrchestratorTaskHeader({
  task,
  title,
  chatKey,
  running,
  onClose,
}: {
  task: OrchestratorTask;
  title: string;
  chatKey: string;
  running: boolean;
  onClose: () => void;
}) {
  const { settings } = useOrchestrator();
  const { projectName, accountLabel } = useOrchestratorNames();
  const [why, setWhy] = useState(false);
  const scope = taskScope(task);
  const { states } = useScopeStates(scope !== null, scope ? [scope] : []);
  const session = taskSession(task, states);
  const inSidebar = session ? !session.orchestrator?.hidden : false;
  const role = roleById(settings.roles, task.role);
  const account = accountLabel(task.accountId);
  const project = projectName(task.projectPath) || task.projectPath || "";
  return (
    <header data-orchestrator-task-header={task.id} className="flex shrink-0 flex-col gap-1.5 border-b border-line py-2 pr-2 pl-2">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={why}
          aria-label={`${title}, in ${project}. Show how it was routed`}
          data-task-route
          onClick={() => setWhy((value) => !value)}
          className="flex h-7 min-w-0 shrink items-center gap-1.5 overflow-hidden rounded-full px-2 text-13 font-medium whitespace-nowrap text-ink transition-colors hover:bg-hover"
        >
          <ProjectIcon path={task.projectPath} name={project} />
          <span data-task-chat-title className="min-w-0 truncate">
            {title}
          </span>
          <span data-task-project className="max-w-40 shrink-0 truncate font-normal text-ink-3">
            {project}
          </span>
          <span className="shrink-0 text-ink-3">
            <Icon icon={why ? ArrowUp01Icon : ArrowDown01Icon} size={12} />
          </span>
        </button>
        <span className="flex-1" />
        <TaskMenu task={task} chatKey={chatKey} running={running} inSidebar={inSidebar} onClose={onClose} />
        <IconButton label="Close" shortcut="Esc" icon={Cancel01Icon} side="bottom" data-run-chat-close onClick={onClose} />
      </div>
      {why && (
        <div data-task-route-details className="grid gap-1 px-2.5 pb-0.5" style={{ animation: "fade-in var(--duration-base) var(--ease-enter)" }}>
          <p className="flex min-w-0 items-center gap-1.5 text-12 whitespace-nowrap text-ink-2">
            <Mascot size={14} color={settings.mascotColor} />
            {role && (
              <>
                <span className="shrink-0">{role.name}</span>
                <span className="text-ink-3">·</span>
              </>
            )}
            <span className="flex min-w-16 items-center gap-1.5">
              <ModelLabel route={task} />
            </span>
            <span className="text-ink-3">·</span>
            <span data-task-account className="min-w-12 truncate">
              {account}
            </span>
          </p>
          <p className="text-12 text-ink-3">{routeReason(task, "this computer", account)}</p>
        </div>
      )}
    </header>
  );
}
