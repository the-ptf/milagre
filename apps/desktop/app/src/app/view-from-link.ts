import type { RefObject } from "react";
import { nextRecentProject } from "../lib/project-list";
import type { AppView } from "../lib/run-pane";

type LinkExit = {
  project: RefObject<{ path: string } | null>;
  link: RefObject<{ link: { id: string } } | null>;
  navigation: RefObject<number>;
  show: (view: AppView) => void;
  switchProject: (path: string, options: { keepView: true }) => unknown;
  clear: (link: null) => void;
};

/** Leaves the shown Link for `next` in the loaded Project, or the most recent one, unless the user moved on meanwhile. */
export async function openViewFromLink(next: AppView, { project, link, navigation, show, switchProject, clear }: LinkExit) {
  const [loaded, id, started] = [project.current?.path, link.current?.link.id, navigation.current];
  const path = loaded ?? (await nextRecentProject());
  if (!path || !id || link.current?.link.id !== id || started !== navigation.current) return;
  show(next);
  if (path !== loaded) return void switchProject(path, { keepView: true });
  link.current = null;
  clear(null);
}
