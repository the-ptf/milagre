import { useRef, useState, type ReactNode } from "react";
import { Pressable, Text, TextInput, View, type ViewInstance as NativeView } from "react-native";
import { addFolder, emptyLayout, folderLines, placeItem, readLayout, toggleFolder } from "@milagre/shared/sidebar-folders";
import { deviceSetting } from "./device-setting";
import { useTheme } from "./theme";
import type { Row } from "./navigation-build";

const useChatFolders = deviceSetting("milagre.sidebar.chat-folders", emptyLayout(), readLayout, JSON.stringify);
const useProjectFolders = deviceSetting("milagre.sidebar.project-folders", emptyLayout(), readLayout, JSON.stringify);
const rootKey = "sidebar-folder-root";

function partition(rows: Row[], chats: boolean) {
  const groups = new Map<string, Row[]>();
  const before: Row[] = [],
    after: Row[] = [];
  let group: Row[] | undefined;
  for (const row of rows) {
    if (chats && row.kind === "chat" && row.chat.pinned) {
      before.push(row);
      group = undefined;
      continue;
    }
    if (chats ? row.kind === "chat" && !row.subchat : row.kind === "project" && !row.member) {
      group = [row];
      groups.set(row.key, group);
    } else if (group && ["chat", "project", "notice", "worktree"].includes(row.kind)) group.push(row);
    else {
      group = undefined;
      (groups.size ? after : before).push(row);
    }
  }
  return { groups, before, after };
}

function folderRow(key: string, name: string): Row {
  return { key, name, path: "", kind: "section" };
}

export function useNavigationFolders(rows: Row[], chats: boolean, enabled: boolean) {
  const chat = useChatFolders(),
    project = useProjectFolders();
  const [layout, save] = chats ? chat : project;
  const [moving, setMoving] = useState(false);
  const refs = useRef(new Map<string, NativeView>());
  const { before, groups, after } = partition(rows, chats);
  const keys = [...groups.keys()];
  const lines = folderLines(layout, keys);
  const folders = new Map(layout.folders.map((folder) => [folder.id, folder]));
  const nested = new Set(lines.filter((line) => line.parent).flatMap((line) => groups.get(line.key)?.map((row) => row.key) ?? []));
  const arranged = lines.flatMap(({ key, folder }) => (folder ? [folderRow(key, folder.name)] : (groups.get(key) ?? [])));
  const drop = async (source: string, y: number) => {
    const boxes = await Promise.all(
      [...refs.current].map(
        ([id, node]) =>
          new Promise<{ id: string; top: number; height: number }>((resolve) =>
            node.measureInWindow((_x, top, _width, height) => resolve({ id, top, height })),
          ),
      ),
    );
    setMoving(false);
    const hit = boxes.find((box) => box.height && y >= box.top && y < box.top + box.height);
    if (!hit) return;
    const edge = folders.has(hit.id) ? "inside" : y < hit.top + hit.height / 2 ? "before" : "after";
    save(placeItem(layout, keys, source, hit.id === rootKey ? null : hit.id, edge));
  };
  const register = (key: string, node: NativeView | null) => {
    if (node) refs.current.set(key, node);
    else refs.current.delete(key);
  };
  return {
    rows: enabled ? [...before, ...arranged, ...after] : rows,
    toolbar: enabled && <FolderToolbar create={(name) => save(addFolder(layout, "folder:" + Date.now(), name))} />,
    reorderProjects: enabled && !chats && layout.order.length ? (host: string, path: string, y: number) => void drop(host + "|" + path, y) : undefined,
    moving,
    wrap(row: Row, body: ReactNode) {
      if (!enabled) return body;
      const folder = folders.get(row.key);
      if (folder)
        return (
          <FolderButton
            label={folder.name}
            closed={folder.closed}
            register={(node) => register(row.key, node)}
            toggle={() => save(toggleFolder(layout, row.key))}
          />
        );
      if (!groups.has(row.key)) return nested.has(row.key) ? <View style={{ marginLeft: 16 }}>{body}</View> : body;
      return (
        <View style={{ flexDirection: "row", alignItems: "flex-start", marginLeft: nested.has(row.key) ? 16 : 0 }}>
          <View style={{ flex: 1 }}>{body}</View>
          <DragHandle
            register={(node) => register(row.key, node)}
            start={() => setMoving(true)}
            cancel={() => setMoving(false)}
            drop={(y) => void drop(row.key, y)}
          />
        </View>
      );
    },
    root: enabled && moving && <FolderButton label="Move to top level" register={(node) => register(rootKey, node)} />,
  };
}

type Register = (node: NativeView | null) => void;
function DragHandle({ register, start, cancel, drop }: { register: Register; start: () => void; cancel: () => void; drop: (y: number) => void }) {
  const { colors } = useTheme();
  return (
    <View
      ref={register}
      collapsable={false}
      accessibilityLabel="Drag to move"
      onStartShouldSetResponder={() => true}
      onResponderGrant={start}
      onResponderRelease={(event) => drop(event.nativeEvent.pageY)}
      onResponderTerminate={cancel}
      onResponderTerminationRequest={() => false}
      style={{ padding: 12 }}
    >
      <Text style={{ color: colors.muted }}>⠿</Text>
    </View>
  );
}

function FolderButton({ register, label, closed, toggle }: { register: Register; label: string; closed?: boolean; toggle?: () => void }) {
  const { colors } = useTheme();
  return (
    <View ref={register} collapsable={false}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: closed === undefined ? undefined : !closed }}
        onPress={toggle}
        style={{ padding: 12 }}
      >
        <Text style={{ color: colors.text }}>
          {closed === undefined ? "" : closed ? "▸ " : "▾ "}
          {label}
        </Text>
      </Pressable>
    </View>
  );
}

function FolderToolbar({ create }: { create: (name: string) => void }) {
  const [name, setName] = useState<string | null>(null);
  const { colors } = useTheme();
  const submit = () => {
    if (name?.trim()) {
      create(name);
      setName(null);
    }
  };
  if (name === null) return <FolderButton register={() => {}} label="New folder" toggle={() => setName("")} />;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 12 }}>
      <TextInput
        autoFocus
        accessibilityLabel="Folder name"
        placeholder="Folder name"
        value={name}
        onChangeText={setName}
        onSubmitEditing={submit}
        style={{ flex: 1, color: colors.text }}
      />
      <FolderButton register={() => {}} label="Create" toggle={submit} />
      <FolderButton register={() => {}} label="Cancel" toggle={() => setName(null)} />
    </View>
  );
}
