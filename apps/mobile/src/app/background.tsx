import { useState } from "react";
import { Text, View } from "react-native";
import { usePageClose, usePageParams } from "../panel-page";
import { PopoverFrame } from "../popover-frame";
import { ArrowLeft01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { BACKGROUND_ITEM_LABELS, backgroundItems, type BackgroundItem } from "@milagre/shared/chat-activity";
import type { Subagent } from "@milagre/shared/model";
import { qaFleetFirst, qaPersona, qaPersonaMood } from "@milagre/shared/qa-personas";
import { PersonaAvatar } from "../persona-avatar";
import { useChatPorts } from "../ports";
import { useSession } from "../session";
import { WholeSubagentDetail } from "../subagent-glance";
import { TaskOutput } from "../task-output";
import { CircleButton, EmptyState, ListRow, PageScroll, SheetHeader, useStyles } from "../ui";

export default function BackgroundSheet() {
  const styles = useStyles();
  const { id } = usePageParams<{ id: string }>();
  const close = usePageClose();
  const session = useSession();
  const project = session.snapshot?.project;
  const chat = project?.state.sessions[Number(id)];
  const chatKey = `${project?.path}#${id}`;
  const { ports } = useChatPorts(project ? session.client : null, chatKey);
  const listed = backgroundItems(chat, ports);
  const { fleet, others } = qaFleetFirst(listed.map((item) => ({ ...item, agentType: item.agent?.agentType })));
  const items = [...fleet, ...others];
  const [selection, setSelected] = useState<(BackgroundItem & { chatKey: string }) | null>(null);
  const selected = selection?.chatKey === chatKey ? selection : null;
  const current = items.find((item) => item.type === selected?.type && item.id === selected.id);
  const child = current ?? (selected?.type === "command" ? selected : undefined);
  return (
    <PopoverFrame height={420} onDismiss={close}>
      <PageScroll style={styles.screen} contentContainerStyle={{ padding: 0, gap: 0, paddingBottom: 40 }}>
        <SheetHeader
          title={child?.title ?? "Background tasks"}
          leading={
            <CircleButton
              label={child ? "Back to tasks" : "Close"}
              icon={child ? ArrowLeft01Icon : Cancel01Icon}
              onPress={() => (child ? setSelected(null) : close())}
            />
          }
        />
        <View style={{ paddingHorizontal: 16, paddingTop: 8, gap: 8 }}>
          {child && !current && <Text style={styles.muted}>No longer running</Text>}
          {child ? (
            child.agent ? (
              <WholeSubagentDetail
                agent={child.agent}
                read={() => session.client!.call("chat:subagent", [project!.path, Number(id), child.id]) as Promise<Subagent>}
              />
            ) : child.type === "command" ? (
              <TaskOutput key={`${chatKey}:${child.id}`} chatKey={chatKey} taskId={child.id} running={Boolean(current)} />
            ) : (
              <Text style={styles.muted}>This task reports its progress back to the Chat.</Text>
            )
          ) : (
            <>
              {!items.length && <EmptyState title="No background tasks running" />}
              {items.map((item) => {
                const persona = item.agent && qaPersona(item.agent);
                return (
                  <ListRow
                    key={`${item.type}:${item.id}`}
                    title={persona ? persona.name : item.title}
                    subtitle={`${persona ? "QA fleet" : BACKGROUND_ITEM_LABELS[item.type]} · Running`}
                    leading={persona && item.agent ? <PersonaAvatar persona={persona} size={28} mood={qaPersonaMood(item.agent)} /> : undefined}
                    onPress={() => setSelected({ ...item, chatKey })}
                  />
                );
              })}
            </>
          )}
        </View>
      </PageScroll>
    </PopoverFrame>
  );
}
