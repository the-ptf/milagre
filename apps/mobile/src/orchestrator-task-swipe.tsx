import { useCallback, useMemo, useRef, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { ReduceMotion } from "react-native-reanimated";
import { CancelCircleIcon, Delete02Icon, MinusSignCircleIcon } from "@hugeicons/core-free-icons";
import { confirm, confirmSheet } from "./confirm-store";
import { type } from "./design-tokens";
import { Icon, type IconData } from "./icons";
import { useReducedMotion } from "./motion";
import type { BoardItem } from "./orchestrator-board";
import type { OrchestratorStore } from "./orchestrator-store";
import { taskQuickActions, type TaskQuickAction } from "./orchestrator-task-actions";
import { useTheme } from "./theme";
import { PullDown, pressStyle } from "./ui";

const LOOK: Record<TaskQuickAction["id"], { icon: IconData; systemImage: string }> = {
  cancel: { icon: CancelCircleIcon, systemImage: "xmark.circle" },
  remove: { icon: MinusSignCircleIcon, systemImage: "minus.circle" },
  delete: { icon: Delete02Icon, systemImage: "trash" },
};

let revealed: SwipeableMethods | null = null;

/**
 * A phone task row's quick actions. Swiping left reveals them as buttons and touching and holding opens them as a menu; either
 * way each asks before it acts, since a delete can't be undone. The row drops at once and comes back if the computer refuses.
 */
export function TaskSwipeRow({
  item,
  store,
  label,
  onOpen,
  children,
}: {
  item: BoardItem;
  store: OrchestratorStore;
  label: string;
  onOpen: () => void;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const swipeable = useRef<SwipeableMethods>(null);
  const actions = taskQuickActions(item);
  const taskId = item.task.id;
  const latest = useRef({ actions, store });
  latest.current = { actions, store };

  const run = useCallback(
    async (id: string) => {
      if (revealed === swipeable.current) revealed = null;
      swipeable.current?.close();
      const action = latest.current.actions.find((entry) => entry.id === id);
      const target = latest.current.store;
      if (!action) return;
      const { title, message, action: verb, keep } = action.confirm;
      if (!(await confirm(title, message, verb, keep))) return;
      await target.act(action.method, [taskId], { optimisticDrop: taskId }).catch((failure: Error) => {
        confirmSheet(`Couldn't ${action.title.toLowerCase()} it`, failure.message, [{ text: "OK", style: "cancel" }]);
      });
    },
    [taskId],
  );

  const shown = actions.map((action) => action.id).join(",");
  const renderRight = useCallback(
    () => (
      <View style={{ flexDirection: "row" }}>
        {latest.current.actions.map((action) => {
          const fill = action.id === "delete" ? colors.red : colors.orange;
          const ink = action.id === "delete" ? colors.onRed : colors.onOrange;
          return (
            <Pressable
              key={action.id}
              onPress={() => void run(action.id)}
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={({ pressed }) => [{ width: 84, alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: fill }, pressStyle({ pressed })]}
            >
              <Icon icon={LOOK[action.id].icon} color={ink} size={20} />
              <Text style={{ color: ink, fontSize: type.caption1, fontWeight: "600" }}>{action.title}</Text>
            </Pressable>
          );
        })}
      </View>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shown` names the actions `latest` holds.
    [shown, colors, run],
  );
  const animationOptions = useMemo(() => ({ reduceMotion: reduced ? ReduceMotion.Always : ReduceMotion.System }), [reduced]);
  const childrenContainerStyle = useMemo(() => ({ backgroundColor: colors.page }), [colors.page]);
  const onOpenSwipe = useCallback(() => {
    if (revealed && revealed !== swipeable.current) revealed.close();
    revealed = swipeable.current;
  }, []);

  const menu = useMemo(
    () => [
      { items: [{ id: "open", title: "Open", systemImage: "arrow.up.right" }] },
      ...(latest.current.actions.length
        ? [
            {
              items: latest.current.actions.map((action) => ({
                id: action.id,
                title: action.confirm.action,
                systemImage: LOOK[action.id].systemImage,
                destructive: true,
              })),
            },
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shown` names the actions `latest` holds.
    [shown],
  );

  return (
    <Swipeable
      ref={swipeable}
      enabled={actions.length > 0}
      animationOptions={animationOptions}
      rightThreshold={48}
      overshootRight={false}
      childrenContainerStyle={childrenContainerStyle}
      renderRightActions={renderRight}
      onSwipeableOpen={onOpenSwipe}
    >
      <PullDown
        label={label}
        title={item.task.title}
        sections={menu}
        onSelect={(id) => (id === "open" ? onOpen() : void run(id))}
        onPress={() => {
          if (revealed === swipeable.current && revealed) {
            revealed.close();
            revealed = null;
            return;
          }
          onOpen();
        }}
      >
        {children}
      </PullDown>
    </Swipeable>
  );
}
