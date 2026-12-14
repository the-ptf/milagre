import { Redirect } from "expo-router";
import { useSession } from "../../../session";
import { ProjectNavigation } from "../../../project-navigation";
import { openFromList } from "../../../tab-navigation";

/** The Chats tab: every Project's Chats. A Chat opens over it, and Back comes here. */
export default function ProjectsScreen() {
  const session = useSession();
  if (!session.client) return <Redirect href="/" />;
  return <ProjectNavigation onNavigate={openFromList} />;
}
