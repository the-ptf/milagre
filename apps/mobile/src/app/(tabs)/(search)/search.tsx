import { useState } from "react";
import { Platform } from "react-native";
import { Redirect, Stack } from "expo-router";
import { useSession } from "../../../session";
import { ProjectNavigation } from "../../../project-navigation";
import { useSearchOrigin } from "../../../search-origin";
import { SearchPullRequests } from "../../../search-pull-requests";
import { openFromList } from "../../../tab-navigation";
import { AndroidSearchField } from "../../../android-search-field";

/** The Search tab: the Chats, Projects, messages, Settings and pull requests matching what is typed in its search field, the tab it was opened from first. */
export default function SearchScreen() {
  const session = useSession();
  const [query, setQuery] = useState("");
  const origin = useSearchOrigin();
  if (!session.client) return <Redirect href="/" />;
  const pullRequests = query.trim() ? <SearchPullRequests query={query} /> : null;
  const pullRequestsFirst = origin === "pull-requests";
  return (
    <>
      {Platform.OS === "android" ? (
        <AndroidSearchField query={query} onChange={setQuery} />
      ) : (
        <Stack.SearchBar placeholder="Search" onChangeText={(event) => setQuery(event.nativeEvent.text)} />
      )}
      <ProjectNavigation
        onNavigate={openFromList}
        search={{
          query,
          header: pullRequestsFirst ? pullRequests : null,
          footer: pullRequestsFirst ? null : pullRequests,
          settingsFirst: origin === "settings",
        }}
      />
    </>
  );
}
