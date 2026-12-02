const LINK = /^(?:milagre(?:-local)?:\/\/\/?|\/)?chat\/?\?(.*)$/i;
const absolute = (value) => value.startsWith("/") || /^[a-z]:[\\/]/i.test(value);
const folderName = (value) => value.split(/[\\/]/).findLast(Boolean) ?? value;
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function chatLink({ projectPath, sessionId, computer }) {
  const query = `project=${encodeURIComponent(projectPath)}&id=${sessionId}`;
  return `milagre://chat?${query}${computer ? `&computer=${encodeURIComponent(computer)}` : ""}`;
}

function readQuery(query) {
  const params = {};
  for (const part of query.split("#")[0].split("&")) {
    const [key, ...value] = part.split("=");
    try {
      params[decodeURIComponent(key)] = decodeURIComponent(value.join("=").replace(/\+/g, " "));
    } catch {
      params[key] = "";
    }
  }
  return params;
}

export function parseChatLink(input) {
  const match = LINK.exec(String(input).trim());
  const params = match ? readQuery(match[1]) : {};
  if (params.project === undefined) return null;
  const projectPath = params.project.trim();
  if (!absolute(projectPath)) throw new Error("This Chat link has no Project path.");
  const id = (params.id ?? "").trim();
  const sessionId = /^\d{1,15}$/.test(id) ? Number(id) : 0;
  if (sessionId < 1) throw new Error("This Chat link has no Chat number.");
  const computer = params.computer?.trim();
  return computer ? { projectPath, sessionId, computer } : { projectPath, sessionId };
}

export async function findLinkedChat(link, computers, locate) {
  const named = link.computer ? computers.filter((computer) => sameName(computer.name, link.computer)) : computers;
  if (!named.length) return { error: link.computer ? `No paired computer is named ${link.computer}.` : "Pair a computer to open this Chat." };
  const request = { path: link.projectPath, sessionId: link.sessionId };
  let missing = null;
  for (const computer of named) {
    const found = await Promise.resolve()
      .then(() => locate(computer, request))
      .catch(() => null);
    if (found?.projectPath && !found.missing) return { computer, projectPath: found.projectPath, sessionId: link.sessionId };
    if (found?.missing === "chat") missing = { computer, projectPath: found.projectPath ?? link.projectPath };
    else if (found?.missing === "project" && !missing) missing = { computer: null };
  }
  const project = folderName(link.projectPath);
  if (missing?.computer) return { error: `${folderName(missing.projectPath)} has no Chat ${link.sessionId}.` };
  if (missing) return { error: link.computer ? `${named[0].name} has no Project at ${link.projectPath}.` : `No computer has the Project ${project}.` };
  return { error: link.computer ? `${named[0].name} isn't reachable right now.` : `Couldn't reach a computer with the Project ${project}.` };
}
