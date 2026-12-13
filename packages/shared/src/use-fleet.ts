import { useCallback, useEffect, useState } from "react";
import { canReach, type FleetCommand, type FleetMember, type FleetPermission, type FleetState } from "./fleet.mjs";

export type FleetAction = {
  label: string;
  run(): void;
  selected?: boolean;
  danger?: boolean;
};
export type FleetSection = {
  title: string;
  detail?: string;
  actions: FleetAction[];
};
type Options = {
  command(input: FleetCommand): Promise<FleetState>;
  connect(member: FleetMember): Promise<void>;
  initialLink?: string;
  scanToken?: string;
  scanInvite?: () => void;
};
const action = (label: string, run: () => void, selected?: boolean): FleetAction => ({ label, run, selected });
function waitingSection(snap: FleetState["snapshot"] | undefined, clear: FleetAction, retry: () => void): FleetSection {
  if (snap && "pending" in snap) return { title: "Compare this code", detail: snap.code, actions: [clear] };
  return {
    title: "Fleet access unavailable",
    detail: "Retry your invitation or clear local Fleet settings.",
    actions: [action("Retry invitation", retry), clear],
  };
}
function computerChoices(me: FleetMember, members: FleetMember[], mode: FleetPermission, setMode: (p: FleetPermission) => void): FleetSection {
  const choices: FleetAction[] = [];
  if (me.scope === "all") choices.push(action("All computers, including future ones", () => setMode({ ...mode, scope: "all" }), mode.scope === "all"));
  const computers = members.filter((m) => m.kind === "computer" && (me.scope === "all" || me.scope.includes(m.id)));
  for (const host of computers) {
    const ids = mode.scope === "all" ? computers.map((m) => m.id) : mode.scope;
    choices.push(
      action(
        host.name,
        () =>
          setMode({
            ...mode,
            scope: ids.includes(host.id) ? ids.filter((id) => id !== host.id) : [...ids, host.id],
          }),
        mode.scope === "all" || ids.includes(host.id),
      ),
    );
  }
  return { title: "Computers", actions: choices };
}
function scopeLabel(member: FleetMember, members: FleetMember[]) {
  return member.scope === "all"
    ? "All computers"
    : members
        .filter((m) => member.scope.includes(m.id))
        .map((m) => m.name)
        .join(", ") || "No computers";
}
function connectionDetail(member: FleetMember, members: FleetMember[]) {
  const destinations = members.filter((m) => canReach(member, m)).map((m) => m.name);
  const sources = members.filter((m) => canReach(m, member)).map((m) => m.name);
  const sharing = member.kind === "computer" && !member.host ? "Not sharing Projects yet" : "";
  return [sharing, destinations.length ? "Can reach " + destinations.join(", ") : "", sources.length ? "Reached by " + sources.join(", ") : ""]
    .filter(Boolean)
    .join(" · ");
}
function accessChoices(me: FleetMember, mode: FleetPermission, setMode: (v: FleetPermission) => void) {
  const access = [action("Chats only", () => setMode({ ...mode, access: "chats" }), mode.access === "chats")];
  if (me.access === "full") access.push(action("Full control", () => setMode({ ...mode, access: "full" }), mode.access === "full"));
  if (me.role === "admin")
    for (const role of ["member", "approver", "admin"] as const)
      access.push(
        action(
          {
            member: "Member",
            approver: "Can approve joins",
            admin: "Administrator",
          }[role],
          () => setMode({ ...mode, role }),
          mode.role === role,
        ),
      );
  return access;
}
function fleetActions() {
  let running = false;
  return {
    busy: () => running,
    begin() {
      if (running) return false;
      running = true;
      return true;
    },
    end() {
      running = false;
    },
  };
}
function joinOrScan(link: string, scan: (() => void) | undefined, join: (link: string) => void) {
  if (scan && !link.trim()) scan();
  else join(link);
}
function useInitialInvite(initialLink: string, scanToken: string | undefined, setLink: (text: string) => void, join: (link: string) => void) {
  useEffect(() => {
    if (!initialLink) return;
    setLink(initialLink);
    if (scanToken) join(initialLink);
  }, [initialLink, scanToken]);
}
export function useFleet({ command, connect, initialLink = "", scanToken, scanInvite }: Options) {
  const [state, setState] = useState<FleetState | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [activity] = useState(fleetActions);
  const [link, setLinkText] = useState(initialLink);
  const [invitation, setInvitation] = useState<{
    link: string;
    until: number;
  } | null>(null);
  const [selected, select] = useState("");
  const [editing, edit] = useState("");
  const [revision, setRevision] = useState(0);
  const [confirmed, confirm] = useState("");
  const [mode, setMode] = useState<FleetPermission>({
    scope: "all",
    access: "chats",
    role: "member",
  });
  const apply = useCallback(
    async (input: FleetCommand) => {
      const result = await command(input);
      setState(result);
      if (result.link && result.until) setInvitation({ link: result.link, until: result.until });
      return result;
    },
    [command],
  );
  const setLink = (text: string) => {
    setError("");
    setLinkText(text);
  };
  useEffect(() => {
    let active = true;
    let refreshing = false;
    async function refresh() {
      setNow(Date.now());
      if (activity.busy() || refreshing) return;
      refreshing = true;
      try {
        const local = await command({ op: "local" });
        if (active && !activity.busy()) setState(local);
        if (local.fleet && active && !activity.busy()) {
          const next = await command({ op: "read" });
          if (active && !activity.busy()) {
            setState(next);
            setError("");
          }
        }
      } catch (e) {
        if (active && !activity.busy()) setError((e as Error).message);
      } finally {
        refreshing = false;
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [command, activity]);
  async function perform(work: () => Promise<unknown>) {
    if (!activity.begin()) return;
    setBusy(true);
    setError("");
    try {
      await work();
      confirm("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      activity.end();
      setBusy(false);
    }
  }
  const run = (input: FleetCommand) => void perform(() => apply(input));
  useInitialInvite(initialLink, scanToken, setLink, (invite) => run({ op: "join", link: invite }));
  const snap = state?.snapshot;
  const directory = snap && "members" in snap ? snap : null;
  const members = directory?.members ?? [];
  const me = members.find((m) => m.id === directory?.me);
  const member = members.find((m) => m.id === selected);
  const sections: FleetSection[] = [];

  const remove = (label: string, input: FleetCommand) =>
    action(confirmed === label ? "Confirm · " + label : label, () => (confirmed === label ? run(input) : confirm(label)));
  if (state && !state.fleet)
    sections.push({
      title: "Join a fleet",
      detail: "Paste an invitation from an authorized device, or start a fleet here.",
      actions: [
        action("Join fleet", () => joinOrScan(link, scanInvite, (text) => run({ op: "join", link: text }))),
        action("Create fleet", () => run({ op: "create" })),
      ],
    });
  else if (state?.fleet && !me) sections.push(waitingSection(snap, remove("Clear local Fleet settings", { op: "forget" }), () => run({ op: "join", link })));
  if (me) {
    for (const req of directory?.requests ?? [])
      sections.push({
        title: req.member.name + " is asking to join",
        detail: "Compare this code on both devices · " + req.code,
        actions: [
          action("Review access", () => {
            setRevision(directory!.revision);
            edit(req.member.id);
            setMode({ scope: me.scope, access: "chats", role: "member" });
          }),
          action("Deny", () => run({ op: "deny", id: req.member.id, code: req.code })),
        ],
      });
    const req = directory?.requests.find((r) => r.member.id === editing);
    const changing = members.find((m) => m.id === editing);
    if (req || changing) {
      sections.push(computerChoices(me, members, mode, setMode));
      const access = accessChoices(me, mode, setMode);
      sections.push({
        title: "Access for " + (req?.member.name ?? changing?.name),
        actions: [
          ...access,
          action(
            req ? "Allow" : "Save access",
            () =>
              void perform(async () => {
                await apply({
                  op: req ? "allow" : "edit",
                  id: editing,
                  code: req?.code,
                  revision,
                  ...mode,
                });
                edit("");
              }),
          ),
          action("Cancel", () => edit("")),
        ],
      });
    }
    if (member) {
      const actions: FleetAction[] = [];
      if (member.host && canReach(me, member)) actions.push(action("Open computer", () => void perform(() => connect(member))));
      if (me.role === "admin")
        actions.push(
          action("Change access", () => {
            setMode({
              role: member.role,
              scope: member.scope,
              access: member.access,
            });
            setRevision(directory!.revision);
            edit(member.id);
          }),
        );
      if (me.role === "admin" && member.id !== me.id) actions.push(remove("Remove " + member.name, { op: "remove", id: member.id }));
      sections.push({
        title: member.name,
        detail: [member.access === "full" ? "Full control" : "Chats only", member.role, scopeLabel(member, members), connectionDetail(member, members)]
          .filter(Boolean)
          .join(" · "),
        actions,
      });
    }
    sections.push({
      title: "Fleet settings",
      detail: members.filter((m) => m.role === "admin").length === 1 ? "A second administrator can help you recover access." : undefined,
      actions: [remove("Leave fleet", { op: "leave" }), remove("Reset Fleet on this device", { op: "forget" })],
    });
  }
  return {
    state,
    me,
    members,
    map: fleetMap(
      members,
      selected,
      now,
      directory?.requests.map((r) => ({
        ...r.member,
        ...(r.member.id === editing ? mode : { role: "member" as const, access: "chats" as const, scope: [] }),
        pending: true,
      })) ?? [],
    ),
    sections,
    busy,
    error,
    link,
    setLink,
    needsLink: !state?.fleet || (!me && !(snap && "pending" in snap)),
    selected,
    select: (id: string) => {
      select(id);
      edit("");
      confirm("");
    },
    run,
    perform,
    invite: () => run({ op: "invite" }),
    invitation: me && invitation && invitation.until > now ? invitation : null,
    dismissInvite: () => setInvitation(null),
  };
}
type MapMember = FleetMember & { pending?: boolean };
function mapNode(member: MapMember, side: number, row: number, now: number) {
  const minutes = member.lastSeen ? Math.max(0, Math.floor((now - member.lastSeen) / 60000)) : null;
  const offline = minutes !== null && minutes >= 2;
  const age =
    minutes === null
      ? "Waiting for status"
      : minutes < 2
        ? "Seen just now"
        : minutes < 60
          ? `Seen ${minutes} min ago`
          : minutes < 1440
            ? `Seen ${Math.floor(minutes / 60)} h ago`
            : `Seen ${Math.floor(minutes / 1440)} d ago`;
  return {
    member,
    side,
    row,
    offline,
    label: member.pending ? "Asking to join" : age,
  };
}
export function fleetMap(approved: FleetMember[], selected: string, now: number, requests: MapMember[]) {
  const members: MapMember[] = [...approved, ...requests];
  const phones = members.filter((m) => m.kind === "phone"),
    computers = members.filter((m) => m.kind === "computer");
  const nodes = [...phones.map((m, i) => mapNode(m, 0, i, now)), ...computers.map((m, i) => mapNode(m, 1, i, now))];
  const lines = nodes.flatMap((from) =>
    nodes
      .filter((to) => !to.member.pending && canReach(from.member, to.member))
      .map((to) => ({
        from,
        to,
        dashed: Boolean(from.offline || to.offline || from.member.pending),
        highlight: !selected || selected === from.member.id || selected === to.member.id,
      })),
  );
  return { nodes, lines, rows: Math.max(phones.length, computers.length, 1) };
}
