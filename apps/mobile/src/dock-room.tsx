import { createContext, useContext } from "react";
import { useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

const DockRoom = createContext(Number.POSITIVE_INFINITY);

export const DockRoomProvider = DockRoom.Provider;

/** The height the Chat's composer dock may take between the header and the keyboard. */
export function useDockRoom() {
  return useContext(DockRoom);
}

const FIELD_SHARE = 0.32;
const FIELD_CAP = 140;
const FIELD_FLOOR = 66;

/** The composer field's font size, and how tall it may grow before it scrolls. */
export function useFieldSize(typeScale: number) {
  const room = useDockRoom();
  return { inputSize: Math.round(16 * typeScale), cap: Math.max(FIELD_FLOOR, Math.min(FIELD_CAP, Math.round(room * FIELD_SHARE))) };
}

const QUESTION_RESERVE = 150;
const QUESTION_FLOOR = 120;
const QUESTION_CAP = 420;

/** The question card scrolls its header and options as one; only the answer row under it stays put. */
export function questionCap(room: number) {
  return Math.max(QUESTION_FLOOR, Math.min(QUESTION_CAP, room - QUESTION_RESERVE));
}

const BTW_SHARE = 0.3;
const BTW_CAP = 220;
const BTW_FLOOR = 72;

export function btwCap(room: number) {
  return Math.max(BTW_FLOOR, Math.min(BTW_CAP, Math.round(room * BTW_SHARE)));
}

const ROOM_FLOOR = 220;
const ROOM_GAP = 8;

/** Where the dock sits: its bottom padding, the header's bottom edge, and how far it rises over the keyboard. */
export type DockPlace = { padding: number; top: number; lift: number };

export function useDockRoomSize({ top, lift }: DockPlace) {
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  return Math.max(ROOM_FLOOR, height - top - (keyboard > 0 ? keyboard + lift : 0) - ROOM_GAP);
}
