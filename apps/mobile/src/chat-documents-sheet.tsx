import { View, Text } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BookOpen01Icon, Cancel01Icon } from "./icon-data";
import { Icon } from "./icons";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { CircleButton, PageScroll, useStyles } from "./ui";
import { ChatDocumentsList } from "./chat-documents-list";

export function ChatDocumentsSheet({ hostId, chatId, blocked }: { hostId?: string; chatId?: string; blocked?: string }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { client } = useSession();
  const source = client && chatId && hostId === client.url ? client : null;
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.page, paddingBottom: insets.bottom }}>
      <View style={{ flexDirection: "row", alignItems: "center", padding: 16, gap: 12 }}>
        <Icon icon={BookOpen01Icon} tone="ink2" size={24} />
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={styles.subtitle}>
            Documents
          </Text>
          <Text style={styles.muted}>This Chat</Text>
        </View>
        <CircleButton label="Close documents" icon={Cancel01Icon} onPress={() => router.back()} />
      </View>
      <PageScroll
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 }}
      >
        {chatId ? (
          <ChatDocumentsList client={source} target={{ chatId }} blocked={blocked || null} />
        ) : (
          <Text style={styles.muted}>Open Documents from a Chat.</Text>
        )}
      </PageScroll>
    </View>
  );
}
