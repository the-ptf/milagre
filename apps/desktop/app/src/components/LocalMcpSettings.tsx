import { Fragment, useEffect, useState } from "react";
import {
  LOCAL_MCP_PERMISSION_COPY,
  LOCAL_MCP_PERMISSION_MODES,
  emptyLocalMcpDraft,
  localMcpClientConfig,
  localMcpClientDetail,
  localMcpConfiguration,
  localMcpDescription,
  localMcpDraftFor,
  localMcpDraftValid,
  localMcpReadOnly,
  localMcpWritable,
  setLocalMcpDraftKind,
  toggleLocalMcpDraftConnector,
  toggleLocalMcpDraftProject,
  type LocalMcpClient,
  type LocalMcpDraft,
  type LocalMcpStatus,
} from "@milagre/shared/local-mcp";
import { useLocalMcp } from "@milagre/shared/use-local-mcp";
import type { ConnectorSummary } from "@milagre/shared/connectors";
import type { MilagreBridge } from "../electron";
import { ScrollArea } from "./primitives/ScrollArea";
import { Checkbox } from "./primitives/Checkbox";
import { RadioGroup, RadioGroupItem } from "./primitives/RadioGroup";
import { Button } from "./primitives/Button";
import { FIELD, FIELD_LABEL } from "./primitives/Field";
import { InlineError } from "./primitives/InlineError";

const input = `${FIELD} mt-1`;

export function LocalMcpSettings({ bridge }: { bridge: MilagreBridge }) {
  const local = useLocalMcp(bridge.localMcp);
  const [setup, setSetup] = useState<string | null>(null);
  const [draft, setDraft] = useState(emptyLocalMcpDraft);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const custom = local.status?.connections.filter((c) => !c.clientId) ?? [];
  const open = (client?: LocalMcpClient) => {
    local.dismiss();
    setCopied(false);
    setCopyError(false);
    setSetup(client?.id ?? "custom");
    setDraft(client?.connection ? localMcpDraftFor(client.connection) : { ...emptyLocalMcpDraft(), label: client?.label ?? "" });
  };
  const submit = async (client?: LocalMcpClient) => {
    const config = { ...localMcpConfiguration(draft), ...(client?.connection?.expiresAt ? { expiresAt: client.connection.expiresAt } : {}) };
    const saved = client ? await local.enableClient(client.id, config) : await local.create(config);
    if (saved) setSetup(null);
  };
  const editor = (client?: LocalMcpClient) =>
    local.status && (
      <form
        data-local-setup
        className="space-y-4 bg-hover px-4 py-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(client);
        }}
      >
        <h3 className="text-13 font-medium text-ink">{client ? `Access for ${client.label}` : "Custom connection"}</h3>
        {!client && (
          <label className={`block ${FIELD_LABEL}`}>
            Connection name
            <input
              autoFocus
              aria-label="Connection name"
              className={input}
              value={draft.label}
              onChange={(event) => setDraft({ ...draft, label: event.target.value })}
            />
          </label>
        )}
        <ScopeFields draft={draft} onChange={setDraft} status={local.status} />
        <ConnectorFields draft={draft} onChange={setDraft} connectors={bridge.connectors} />
        <div className="flex gap-2">
          <Button type="submit" disabled={local.busy || !localMcpDraftValid(draft)}>
            {local.busy ? "Saving…" : client ? (client.enabled ? "Save access" : `Enable ${client.label}`) : "Create configuration"}
          </Button>
          <Button variant="secondary" disabled={local.busy} onClick={() => setSetup(null)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  return (
    <section data-local-mcp className="mt-5 space-y-6">
      <p className="max-w-prose text-13 text-ink-2">
        Connect your local tools to Milagre. Choose which Projects, Designs and Connectors each app can use when you enable it.
      </p>
      <InlineError>{local.error}</InlineError>
      {!local.status && !local.error && (
        <p role="status" className="text-13 text-ink-2">
          Loading client settings…
        </p>
      )}
      <div className="divide-y divide-line" aria-busy={local.busy}>
        {(local.status?.clients ?? []).map((client) => (
          <Fragment key={client.id}>
            <div data-local-client={client.id} className="flex min-h-14 items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="text-13 font-medium text-ink">{client.label}</p>
                {localMcpClientDetail(client) && (
                  <p className={`mt-1 break-words text-12 ${client.problem ? "text-red-ink" : "text-ink-2"}`}>{localMcpClientDetail(client)}</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {(client.enabled || client.state === "error") && (
                  <Button variant="quiet" size={24} disabled={local.busy} onClick={() => open(client)}>
                    Set up
                  </Button>
                )}
                <McpCheckbox
                  label={`Enable ${client.label}`}
                  checked={client.enabled}
                  expanded={setup === client.id}
                  disabled={local.busy || client.state === "unavailable"}
                  onClick={() => {
                    if (client.enabled) {
                      setSetup(null);
                      void local.disableClient(client.id);
                    } else if (setup === client.id) setSetup(null);
                    else open(client);
                  }}
                />
              </div>
            </div>
            {setup === client.id && editor(client)}
          </Fragment>
        ))}
      </div>
      <div className="flex items-start justify-between gap-4">
        <p className="max-w-prose text-12 text-ink-2">
          Enabled clients are set up when Milagre starts. Restart a client after enabling it; scope changes apply at once. Access stays on the computer running
          Milagre.
        </p>
        <Button variant="quiet" size={24} disabled={local.busy} onClick={() => void local.refresh()}>
          Refresh
        </Button>
      </div>
      <div className="space-y-3 border-t border-line pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-13 font-medium text-ink">Custom MCP</h3>
          <McpCheckbox
            label="Custom MCP"
            checked={customOpen}
            expanded={customOpen}
            aria-controls="custom-mcp-settings"
            disabled={local.busy || !local.status}
            onClick={() => {
              setCustomOpen(!customOpen);
              if (customOpen) {
                if (setup === "custom") setSetup(null);
                local.dismiss();
              } else if (!custom.length) open();
            }}
          />
        </div>
        {customOpen && (
          <div id="custom-mcp-settings" className="space-y-3">
            <p className="text-12 text-ink-2">For another app, create a scoped connection and copy its configuration.</p>
            {setup !== "custom" && !local.credential && (
              <Button variant="secondary" disabled={local.busy || !local.status} onClick={() => open()}>
                Create MCP config
              </Button>
            )}
            {setup === "custom" && editor()}
            {local.credential && (
              <div data-local-credential className="space-y-3 py-2">
                <p className="text-12 text-ink-2">Copy this configuration now. The credential is available only once.</p>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void navigator.clipboard.writeText(localMcpClientConfig(local.credential!)).then(
                        () => {
                          setCopied(true);
                          setCopyError(false);
                        },
                        () => setCopyError(true),
                      )
                    }
                  >
                    {copied ? "Copied" : "Copy MCP config"}
                  </Button>
                  <Button variant="secondary" onClick={local.dismiss}>
                    Done
                  </Button>
                </div>
                <InlineError size={12}>{copyError && "Could not copy. Try again before closing this configuration."}</InlineError>
              </div>
            )}
            {custom.length > 0 && (
              <details>
                <summary className="cursor-pointer py-2 text-12 text-ink-2">Manage custom connections ({custom.length})</summary>
                <ScrollArea chainScroll className="max-h-64 divide-y divide-line">
                  {custom.map((connection) => {
                    const active = !connection.revokedAt && !(connection.expiresAt && Date.parse(connection.expiresAt) <= local.checkedAt);
                    const writable = localMcpWritable(connection);
                    return (
                      <div key={connection.id} data-local-connection className="space-y-2 py-3">
                        <p className="text-13 text-ink">
                          {connection.label}
                          {connection.revokedAt ? " (Revoked)" : !active ? " (Expired)" : ""}
                        </p>
                        <p className="break-words text-12 text-ink-2">{localMcpDescription(connection)}</p>
                        {active && (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="secondary"
                              disabled={local.busy}
                              onClick={() => {
                                setCopied(false);
                                setCopyError(false);
                                void local.rotate(connection.id);
                              }}
                            >
                              Replace credential
                            </Button>
                            {writable && (
                              <Button variant="secondary" disabled={local.busy} onClick={() => void local.update(connection.id, localMcpReadOnly(connection))}>
                                Restrict to read
                              </Button>
                            )}
                            <Button variant="danger-ghost" disabled={local.busy} onClick={() => void local.revoke(connection.id)}>
                              Revoke
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </ScrollArea>
              </details>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
const scopeKindLabel = (kind: LocalMcpDraft["kind"]) => (kind === "projects" ? "Projects" : kind === "all-projects" ? "All Projects" : "Designs only");
function ScopeFields({ draft, onChange, status }: { draft: LocalMcpDraft; onChange: (draft: LocalMcpDraft) => void; status: LocalMcpStatus }) {
  return (
    <>
      <fieldset className="space-y-2">
        <legend className={FIELD_LABEL}>Allow access to</legend>
        <RadioGroup
          aria-label="Allow access to"
          orientation="horizontal"
          value={draft.kind}
          onValueChange={(kind) => onChange(setLocalMcpDraftKind(draft, kind as LocalMcpDraft["kind"]))}
          className="grid-cols-[auto_auto_auto] justify-start gap-4 text-13 text-ink"
        >
          {(["projects", "all-projects", "designs"] as const).map((kind) => (
            <label key={kind} className="flex items-center gap-2">
              <RadioGroupItem value={kind} aria-label={scopeKindLabel(kind)} />
              {scopeKindLabel(kind)}
            </label>
          ))}
        </RadioGroup>
      </fieldset>
      {draft.kind === "projects" ? (
        <ScrollArea chainScroll className="max-h-44 space-y-2">
          {!status.projects.length && <p className="text-12 text-ink-2">Open a Project in Milagre to grant access to it.</p>}
          {status.projects.map((project) => (
            <label key={project.path} className="flex items-start gap-2 text-13 text-ink">
              <Checkbox
                aria-label={project.name}
                className="mt-1"
                checked={draft.projectPaths.includes(project.path)}
                onCheckedChange={() => onChange(toggleLocalMcpDraftProject(draft, project.path))}
              />
              <span className="min-w-0">
                {project.name}
                <span className="block break-all text-12 text-ink-2">{project.path}</span>
              </span>
            </label>
          ))}
        </ScrollArea>
      ) : draft.kind === "all-projects" ? (
        <p className="text-12 text-ink-2">Includes every Project open in Milagre now and any Project added later.</p>
      ) : (
        <>
          <label className={`block ${FIELD_LABEL}`}>
            Chat reference
            <input
              aria-label="Chat reference"
              className={input}
              placeholder="/path/to/project#123"
              value={draft.chatId}
              onChange={(e) => onChange({ ...draft, chatId: e.target.value })}
            />
          </label>
          <label className={`block ${FIELD_LABEL}`}>
            Design IDs
            <input aria-label="Design IDs" className={input} value={draft.designIds} onChange={(e) => onChange({ ...draft, designIds: e.target.value })} />
          </label>
          <p className="text-12 text-ink-2">Use * for all designs in this Chat, or separate IDs with commas. Public sharing is separate.</p>
          {!status.groups.some((g) => g.id === "designs" && g.enabled) && (
            <p className="text-12 text-ink-2">Design tools are unavailable while Designs is off.</p>
          )}
        </>
      )}
      <label className="flex items-start gap-2 text-12 text-ink">
        <Checkbox
          aria-label={draft.kind === "designs" ? "Allow design edits" : "Allow creating Worktrees and Chats and starting tasks"}
          className="mt-0.5"
          checked={draft.write}
          onCheckedChange={(checked) => onChange({ ...draft, write: checked === true })}
        />
        {draft.kind === "designs" ? "Allow design edits" : "Allow creating Worktrees and Chats and starting tasks"}
      </label>
      {draft.write && draft.kind !== "designs" && (
        <fieldset className="space-y-2">
          <legend className={FIELD_LABEL}>{LOCAL_MCP_PERMISSION_COPY.title}</legend>
          <p className="text-12 text-ink-2">{LOCAL_MCP_PERMISSION_COPY.hint}</p>
          <RadioGroup
            aria-label={LOCAL_MCP_PERMISSION_COPY.title}
            orientation="horizontal"
            value={draft.permissionMode}
            onValueChange={(mode) => onChange({ ...draft, permissionMode: mode as LocalMcpDraft["permissionMode"] })}
            className="grid-cols-[auto_auto_auto] justify-start gap-4 text-13 text-ink"
          >
            {LOCAL_MCP_PERMISSION_MODES.map((mode) => (
              <label key={mode.id} className="flex items-center gap-2">
                <RadioGroupItem value={mode.id} aria-label={mode.label} />
                {mode.label}
              </label>
            ))}
          </RadioGroup>
        </fieldset>
      )}
    </>
  );
}

const connectorChoices = [
  ["none", "No connectors"],
  ["all", "All connectors"],
  ["some", "Choose connectors"],
] as const;
function ConnectorFields({
  draft,
  onChange,
  connectors,
}: {
  draft: LocalMcpDraft;
  onChange: (draft: LocalMcpDraft) => void;
  connectors: MilagreBridge["connectors"];
}) {
  const [list, setList] = useState<ConnectorSummary[] | null>(null);
  useEffect(() => {
    let live = true;
    connectors.list().then(
      (items) => live && setList(items),
      () => live && setList([]),
    );
    const off = connectors.onChanged((event) => setList(event.connectors));
    return () => {
      live = false;
      off();
    };
  }, [connectors]);
  return (
    <fieldset className="space-y-2">
      <legend className={FIELD_LABEL}>Connectors</legend>
      <p className="text-12 text-ink-2">Lets this app use the tools of the Connectors on this computer, through Milagre.</p>
      <RadioGroup
        aria-label="Connectors"
        orientation="horizontal"
        value={draft.connectors}
        onValueChange={(value) => onChange({ ...draft, connectors: value as LocalMcpDraft["connectors"] })}
        className="grid-cols-[auto_auto_auto] justify-start gap-4 text-13 text-ink"
      >
        {connectorChoices.map(([value, label]) => (
          <label key={value} className="flex items-center gap-2">
            <RadioGroupItem value={value} aria-label={label} />
            {label}
          </label>
        ))}
      </RadioGroup>
      {draft.connectors === "some" && (
        <ScrollArea chainScroll className="max-h-44 space-y-2">
          {list && !list.length && <p className="text-12 text-ink-2">Add a Connector in Settings › Connectors first.</p>}
          {(list ?? []).map((connector) => (
            <label key={connector.id} className="flex items-start gap-2 text-13 text-ink">
              <Checkbox
                aria-label={connector.name}
                className="mt-1"
                checked={draft.connectorIds.includes(connector.id)}
                onCheckedChange={() => onChange(toggleLocalMcpDraftConnector(draft, connector.id))}
              />
              {connector.name}
            </label>
          ))}
        </ScrollArea>
      )}
    </fieldset>
  );
}

function McpCheckbox({
  label,
  checked,
  expanded,
  controls,
  disabled,
  onClick,
}: {
  label: string;
  checked: boolean;
  expanded: boolean;
  controls?: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Checkbox
      aria-label={label}
      checked={checked}
      aria-expanded={expanded}
      aria-controls={controls}
      disabled={disabled}
      onCheckedChange={onClick}
      className="size-6"
    />
  );
}
