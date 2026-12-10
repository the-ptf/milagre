import { Pressable, View } from "react-native";
import type { PagePinPosition } from "@milagre/shared/page-picker";
import type { PageElement, SavedPageComment } from "@milagre/shared/page-comments";
import { CommentBar, useSentToast } from "./comment-bar";
import { DraftPill, PageCommentPill } from "./comment-pill";
import { AreaOutline } from "./area-draw";
import { space } from "./design-tokens";

export type PageDraft = { key: string; page: { url: string; title: string }; element: PageElement; text: string };
export type PageBox = { kind: "new" | "draft"; key: string } | { kind: "sent"; id: string };

/**
 * Over a Browser page: the boxes drawn for its drafts, the comment bar while commenting, and the open comment's pill at
 * its pin, all placed from the page's pin positions scaled to the view.
 */
export function PageCommentLayer({
  room,
  positions,
  drafts,
  pageDrafts,
  sent,
  box,
  commenting,
  bottom,
  toast,
  onSend,
  onStop,
  onText,
  onCloseBox,
  onScroll,
}: {
  room: { width: number; height: number };
  positions: PagePinPosition[];
  drafts: PageDraft[];
  pageDrafts: PageDraft[];
  sent: SavedPageComment[];
  box: PageBox | null;
  commenting: boolean;
  bottom: number;
  toast: ReturnType<typeof useSentToast>;
  onSend: () => void;
  onStop: () => void;
  onText: (key: string, text: string) => void;
  onCloseBox: (remove?: boolean) => void;
  onScroll: (by: number) => void;
}) {
  const written = drafts.filter((draft) => draft.text.trim()).length;
  const openDraft = box && box.kind !== "sent" ? drafts.find((draft) => draft.key === box.key) : undefined;
  const openSent = box?.kind === "sent" ? sent.find((comment) => comment.id === box.id) : undefined;
  const openId = box ? (box.kind === "sent" ? `sent:${box.id}` : `draft:${box.key}`) : null;
  const at = positions.find((position) => position.id === openId);
  const scale = at ? room.width / at.width : 1;
  const area = openDraft?.element.area;
  const anchor = at && { x: at.x * scale, y: at.y * scale, bottom: area ? (at.y + area.height) * scale : undefined };
  const outlines = pageDrafts.flatMap((draft) => {
    const spot = positions.find((position) => position.id === `draft:${draft.key}`);
    const drawn = draft.element.area;
    if (!spot || !drawn) return [];
    const k = room.width / spot.width;
    return [{ key: draft.key, x: spot.x * k, y: spot.y * k, width: drawn.width * k, height: drawn.height * k }];
  });
  return (
    <>
      {outlines.map(({ key, ...outline }) => (
        <AreaOutline key={key} {...outline} />
      ))}
      {commenting && !box && (
        <View pointerEvents="box-none" style={{ position: "absolute", left: space.gutter, right: space.gutter, bottom, alignItems: "center" }}>
          <CommentBar drafts={written} hint="Tap an element, or hold and drag" onSend={onSend} onClose={onStop} />
        </View>
      )}
      {toast.toast(bottom + 56)}
      {box && (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close the comment"
            style={{ position: "absolute", inset: 0 }}
            onPress={() => onCloseBox()}
          />
          {anchor && openDraft && (
            <DraftPill
              key={openId}
              at={anchor}
              room={room}
              number={pageDrafts.indexOf(openDraft) + 1}
              text={openDraft.text}
              editing={box.kind === "draft"}
              onText={(text) => onText(openDraft.key, text)}
              onKeep={() => onCloseBox()}
              onDelete={() => onCloseBox(true)}
              onCovered={(by) => onScroll(by / scale)}
            />
          )}
          {anchor && openSent && <PageCommentPill at={anchor} room={room} text={openSent.text} resolved={openSent.resolved} onClose={() => onCloseBox()} />}
        </>
      )}
    </>
  );
}
