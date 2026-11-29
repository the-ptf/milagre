const { routeTask } = require("./router.cjs");

function conversationLines(messages) {
  return messages
    .filter((message) => message.role !== "event" && message.text)
    .slice(-10)
    .map(
      (message) =>
        `${message.role === "user" ? "developer" : "you"}: ${message.text}${message.images ? ` [attached ${message.images === 1 ? "1 photo" : `${message.images} photos`}]` : ""}`,
    );
}

function taskLines(tasks, projects, statuses = new Map()) {
  const names = new Map(projects.map((project) => [project.path, project.name]));
  return tasks.map((task) =>
    [task.id, task.title, statuses.get(task.id) ?? task.state, names.get(task.projectPath) ?? "no Project yet", task.provider].filter(Boolean).join(" | "),
  );
}

function replyPrompt(replyTo, text) {
  return replyTo ? `Replying to the message "${replyTo.text}": ${text}` : text;
}

/** The conversation side of a task: the reply and brief for each message, the question before starting, the wait-before-start window, and the events it leaves in the conversation. */
function createTaskFlow({ store, ports, settings, now, starting, projectList, start, placeElsewhere, messageTask, statuses }) {
  const timers = new Map();
  function say(message) {
    return store.addMessage({ at: now(), ...message });
  }

  function settle(messageId) {
    if (messageId && store.read().messages.some((message) => message.id === messageId && message.pending))
      store.updateMessage(messageId, () => ({ pending: false }));
  }

  function announce(task) {
    if (!task) return task;
    if (task.state === "started")
      say({
        role: "event",
        kind: "started",
        taskId: task.id,
        text: `Started ${task.title} with ${task.provider ?? "an agent"}${task.model ? ` (${task.model})` : ""}`,
      });
    if (task.state === "failed") say({ role: "event", kind: "failed", taskId: task.id, text: task.error ?? "Couldn't start this task" });
    return task;
  }

  async function go(taskId) {
    clearTimeout(timers.get(taskId));
    timers.delete(taskId);
    const task = store.task(taskId);
    if (!task || (task.state !== "waiting" && task.state !== "routing")) return task;
    const route = { projectPath: task.projectPath, role: task.role, title: task.title, reason: task.reason.project };
    starting.add(taskId);
    store.updateTask(taskId, () => ({ state: "routing", startAt: null }));
    try {
      return announce((await placeElsewhere(taskId, route).catch(() => null)) ?? (await start(taskId, route)));
    } catch (error) {
      store.updateTask(taskId, () => ({ state: "failed", error: String(error?.message ?? error).slice(0, 300) }));
      return announce(store.task(taskId));
    } finally {
      starting.delete(taskId);
    }
  }

  function schedule(taskId, at) {
    clearTimeout(timers.get(taskId));
    const timer = setTimeout(() => void go(taskId), Math.max(0, at - now()));
    timer.unref?.();
    timers.set(taskId, timer);
  }

  /** Starts a routed task now, or after the owner's wait-before-start window when the Orchestrator briefed it. */
  function waitOrStart(taskId, briefed) {
    const delay = settings().startDelaySeconds;
    if (!briefed || delay <= 0) return go(taskId);
    const startAt = now() + delay * 1000;
    store.updateTask(taskId, () => ({ state: "waiting", startAt }));
    schedule(taskId, startAt);
    return store.task(taskId);
  }

  async function routeAndStart(taskId, messageId = null) {
    const task = store.task(taskId);
    if (!task) return null;
    starting.add(taskId);
    try {
      const config = settings();
      const projects = await projectList();
      const notes = store
        .read()
        .memory.notes.filter((note) => note.enabled)
        .map((note) => (note.project ? `[${projects.find((project) => project.path === note.project)?.name ?? note.project}] ${note.text}` : note.text));
      const history = store.read().messages.filter((message) => message.id !== messageId);
      const others = store.read().tasks.filter((entry) => entry.id !== taskId);
      const known = statuses ? await statuses(others) : new Map();
      const route = await routeTask({
        prompt: replyPrompt(store.read().messages.find((message) => message.id === messageId)?.replyTo, task.request ?? task.prompt),
        projects,
        roles: config.roles,
        notes,
        call: ports.routerCall(config.router),
        conversation: conversationLines(history),
        tasks: taskLines(others, projects, known),
        photos: task.images ?? 0,
        images: task.images ? (ports.images.load(taskId) ?? []) : [],
        name: config.name,
      });
      settle(messageId);
      if (route.intent === "chat" || route.intent === "followup") {
        const target = route.intent === "followup" ? store.task(route.followUp) : null;
        store.update((current) => ({
          ...current,
          tasks: current.tasks.filter((entry) => entry.id !== taskId),
          messages: current.messages.map((message) => (message.id === messageId ? { ...message, taskId: target?.id ?? null } : message)),
        }));
        ports.images.drop(taskId);
        if (!target) say({ role: "bot", text: route.reply });
        else if (target.state !== "started") await actions.replyToTask(target, task.request ?? task.prompt, null, true);
        else
          await messageTask(target.id, task.request ?? task.prompt).then(
            () => say({ role: "bot", taskId: target.id, text: route.reply ?? `Sent to ${target.title}.` }),
            (error) =>
              say({
                role: "bot",
                taskId: target.id,
                text: `I couldn't pass that to ${target.title} (${error?.message ?? error}). Open its Chat to reply there.`,
              }),
          );
        return null;
      }
      const brief = route.brief;
      const base = {
        title: route.title,
        role: route.role,
        reason: { ...task.reason, project: route.reason },
        ...(brief ? { prompt: brief.prompt } : {}),
      };
      if (!route.projectPath && projects.length !== 1 && config.whenUnsure === "ask") {
        store.updateTask(taskId, () => ({ ...base, state: "needs-project" }));
        say({ role: "bot", kind: brief ? "brief" : "needs-project", taskId, text: route.reply ?? "Which Project is this for?", brief });
        return store.task(taskId);
      }
      store.updateTask(taskId, () => ({ ...base, projectPath: route.projectPath ?? projects[0].path }));
      say({ role: "bot", kind: brief ? "brief" : "text", taskId, text: route.reply ?? `On it: ${route.title}.`, brief });
      if (route.question) {
        store.updateTask(taskId, () => ({ state: "needs-answer", question: route.question }));
        return store.task(taskId);
      }
      starting.delete(taskId);
      return await waitOrStart(taskId, Boolean(brief));
    } catch (error) {
      settle(messageId);
      store.updateTask(taskId, () => ({ state: "failed", error: String(error?.message ?? error).slice(0, 300) }));
      return announce(store.task(taskId));
    } finally {
      starting.delete(taskId);
    }
  }

  for (const task of store.read().tasks) if (task.state === "waiting") schedule(task.id, task.startAt ?? now());

  const actions = {
    async answer(taskId, answer, replyTo = null, said = false) {
      const task = store.task(taskId);
      const label = typeof answer === "string" ? answer.trim().slice(0, 2000) : "";
      if (!task || task.state !== "needs-answer" || !task.question) return task;
      if (!label) throw new Error("Pick an answer or type one.");
      if (!said) say({ role: "user", kind: "answer", taskId, text: label, replyTo });
      store.updateTask(taskId, (current) => ({
        prompt: `${current.prompt}\n\n${current.question.text} ${label}`,
        question: null,
        state: "routing",
      }));
      return waitOrStart(taskId, true);
    },
    /** A reply to a task's own message goes to that task: it answers its question, joins its prompt while it waits, or reaches its Chat. */
    async replyToTask(task, text, replyTo, said = false) {
      if (task.state === "needs-answer") return actions.answer(task.id, text, replyTo, said);
      if (!said) say({ role: "user", taskId: task.id, text, replyTo });
      if (task.state === "waiting") {
        store.updateTask(task.id, (current) => ({ prompt: `${current.prompt}\n\n${text}` }));
        say({ role: "bot", taskId: task.id, text: `Added that to ${task.title} before it starts.` });
        return store.task(task.id);
      }
      await messageTask(task.id, text).then(
        () => say({ role: "bot", taskId: task.id, text: `Sent to ${task.title}.` }),
        (error) =>
          say({ role: "bot", taskId: task.id, text: `I couldn't pass that to ${task.title} (${error?.message ?? error}). Open its Chat to reply there.` }),
      );
      return store.task(task.id);
    },
    startNow: (taskId) => go(taskId),
    cancel(taskId) {
      const task = store.task(taskId);
      if (!task || !["waiting", "needs-answer", "needs-project"].includes(task.state)) return task;
      clearTimeout(timers.get(taskId));
      timers.delete(taskId);
      store.update((current) => ({ ...current, tasks: current.tasks.filter((entry) => entry.id !== taskId) }));
      ports.images.drop(taskId);
      say({ role: "event", kind: "cancelled", taskId, text: `Cancelled ${task.title}` });
      return null;
    },
  };
  return { say, announce, routeAndStart, actions };
}

module.exports = { createTaskFlow, taskLines, conversationLines };
