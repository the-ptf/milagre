import { LINK_CHAT_WORKTREES_TEXT, LINK_UPDATE_WORKTREES_TEXT, linkDesignSystem } from "@milagre/shared/worktree-link";
import { useEffect, useState } from "react";
import type { NamedProjectLink } from "@milagre/shared/model";
import { UI_COPY } from "@milagre/shared/model-copy";
import { ipcErrorMessage } from "@milagre/shared/result";
import { ScrollArea } from "./primitives/ScrollArea";
import { Button } from "./primitives/Button";
import { Checkbox } from "./primitives/Checkbox";
import { Select } from "./primitives/Select";
import { Dialog } from "./primitives/Dialog";
import { EmptyState } from "./primitives/EmptyState";
import { FIELD, FIELD_LABEL } from "./primitives/Field";
import { InlineError } from "./primitives/InlineError";
import { ProjectAvatarStack } from "./ProjectAvatarStack";
import { bridgeForKey } from "../lib/computer-bridge";
import { DocumentsList } from "./documents/DocumentsList";
type Project = { id: string; name: string; path: string };
export function LinkProjectDialog({
  link,
  onClose,
  onCreated,
  onDelete,
}: {
  link?: NamedProjectLink;
  onClose: () => void;
  onCreated: (link: NamedProjectLink) => void;
  onDelete?: (link: NamedProjectLink) => void;
}) {
  const bridge = bridgeForKey(link ? `milagre-link:${link.id}` : null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string[]>(() => link?.projectIds ?? []);
  const [name, setName] = useState(link?.name ?? "");
  const [picked, setPicked] = useState<string>();
  const { designSystem, request: designSystemRequest } = linkDesignSystem(link, selected, picked);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    void bridge
      .listProjects()
      .then((rows) => {
        if (live) setProjects(rows);
      })
      .catch((error) => {
        if (live) setError(ipcErrorMessage(error));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, []);
  const missing = (link?.projectIds ?? [])
    .filter((id) => !projects.some((project) => project.id === id))
    .map((id) => ({ id, name: id.split("/").at(-2) ?? "Project", path: "Unavailable" }));
  const filtered = [...projects, ...(loading ? [] : missing)].filter((project) =>
    `${project.name} ${project.path}`.toLowerCase().includes(search.toLowerCase()),
  );
  async function create() {
    if (saving || selected.length < 2 || !name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const request = { name: name.trim(), projectIds: selected, ...designSystemRequest };
      onCreated(await (link ? bridge.updateNamedLink({ id: link.id, ...request }) : bridge.createNamedLink(request)));
    } catch (error) {
      setError(ipcErrorMessage(error));
      setSaving(false);
    }
  }
  return (
    <Dialog
      as="form"
      onSubmit={() => void create()}
      title={<span id="link-dialog-title">{link ? "Edit Link" : "Link Projects"}</span>}
      description={link ? LINK_UPDATE_WORKTREES_TEXT : LINK_CHAT_WORKTREES_TEXT}
      onClose={saving ? undefined : onClose}
      className="flex flex-col"
      actions={
        <>
          {link && onDelete && (
            <Button variant="danger-ghost" data-link-delete disabled={saving} onClick={() => onDelete(link)} className="mr-auto">
              Delete Link…
            </Button>
          )}
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || !name.trim() || selected.length < 2}>
            {link ? (saving ? UI_COPY.saving : "Save") : saving ? "Creating…" : "Create Link"}
          </Button>
        </>
      }
    >
      <label className={`mt-4 ${FIELD_LABEL}`} htmlFor="link-name">
        Link name
      </label>
      <input
        id="link-name"
        autoFocus
        maxLength={100}
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="e.g. RDFood"
        className={`${FIELD} mt-1`}
      />
      <input
        aria-label="Search Projects"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search Projects"
        className={`${FIELD} mt-4`}
      />
      <ScrollArea aria-label="Projects" aria-busy={loading} className="mt-2 max-h-[218px] min-h-0 rounded-control border border-line p-1">
        {loading && (
          <div role="status">
            <span className="sr-only">Loading Projects</span>
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} aria-hidden="true" className="flex h-[52px] items-center gap-2 p-2 motion-safe:animate-pulse">
                <span className="size-4 shrink-0 rounded-inline bg-hover-2" />
                <span className="size-6 shrink-0 rounded-chip bg-hover-2" />
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="h-3 w-32 rounded-inline bg-hover-2" />
                  <span className="h-2.5 w-4/5 rounded-inline bg-hover" />
                </span>
              </div>
            ))}
          </div>
        )}
        {!loading &&
          filtered.map((project) => (
            <label key={project.id} className="flex h-[52px] items-center gap-2 rounded-control p-2 transition-colors hover:bg-hover">
              <Checkbox
                checked={selected.includes(project.id)}
                disabled={saving}
                onCheckedChange={(checked) => setSelected((current) => (checked ? [...current, project.id] : current.filter((id) => id !== project.id)))}
              />
              <ProjectAvatarStack projects={[project]} />
              <span className="min-w-0">
                <span className="block truncate text-13 font-medium" title={project.name}>
                  {project.name}
                </span>
                <span className="block truncate text-11 text-ink-3" title={project.path}>
                  {project.path}
                </span>
              </span>
            </label>
          ))}
        {!loading && !error && !filtered.length && <EmptyState size="compact" title={UI_COPY.noProjects} />}
      </ScrollArea>
      <p className="mt-2 text-12 text-ink-3">{selected.length} selected. Choose at least two Projects.</p>
      {selected.length >= 2 && (
        <div className="mt-4 mb-1 flex items-center justify-between gap-3">
          <span className="min-w-0">
            <span className={`block ${FIELD_LABEL}`}>Design system</span>
            <span className="block text-12 text-ink-3">
              {!designSystem
                ? "Its Project isn't in this Link, so the Link's screens stay frozen until you choose one."
                : "The Link's Chats design with this Project's."}
            </span>
          </span>
          <Select
            label="Design system"
            width={200}
            disabled={saving}
            value={designSystem}
            options={[
              ...(designSystem ? [] : [{ value: "", label: "Choose a Project" }]),
              ...selected.map((id) => ({ value: id, label: [...projects, ...missing].find((project) => project.id === id)?.name ?? "Project" })),
            ]}
            onChange={setPicked}
          />
        </div>
      )}
      {link && (
        <section aria-labelledby="link-documents" className="mt-4 mb-1">
          <span id="link-documents" className={`block ${FIELD_LABEL}`}>
            Documents
          </span>
          <span className="mb-2 block text-12 text-ink-3">Notion pages every Chat in this Link knows about, old and new.</span>
          <DocumentsList api={bridge.chatDocuments} target={{ linkId: link.id }} readOnly={saving} />
        </section>
      )}
      <InlineError size={12} className="mt-3 whitespace-pre-wrap">
        {error}
      </InlineError>
    </Dialog>
  );
}
