export const SIMULATOR_CLICK_CAPTURE: number;
export const SIMULATOR_MIN_DRAG: number;

/** A box on the simulator screen, as fractions of it from its top-left corner. */
export type SimulatorArea = { x: number; y: number; w: number; h: number };

export function simulatorCommentArea(point: { x: number; y: number }, screen: { width: number; height: number }, drawn?: SimulatorArea | null): SimulatorArea;

export type SimulatorComment = {
  id: string;
  device: { name: string; runtime?: string };
  /** Where the user clicked, as fractions of the screen; the corner of the box for a drawn one. */
  point: { x: number; y: number };
  /** The captured part of the screen. */
  area: SimulatorArea;
  /** The user drew the box rather than clicking. */
  drawn: boolean;
  text: string;
};

export function simulatorCommentImageName(id: string): string;
export function isSimulatorCommentImage(name: string): boolean;
export function simulatorCommentsInOrder<T extends { device: { name: string; runtime?: string } }>(comments: T[]): T[];
export function simulatorCommentsMessage(comments: SimulatorComment[]): string;

export type ParsedSimulatorComment = {
  id: string;
  number: number;
  device: { name: string; runtime?: string };
  /** "Tap at x 0.52, y 0.4" or "Area at x 0.1, y 0.2, 0.3×0.18 of the screen". */
  where: string;
  drawn: boolean;
  text: string;
};
/** Null for any other message. */
export function parseSimulatorComments(body: string): ParsedSimulatorComment[] | null;

export type SimulatorCaptureBox = {
  screenWidth: number;
  screenHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  outputWidth: number;
  outputHeight: number;
};
export function simulatorCaptureBox(
  geometry: { width: number; height: number; rawWidth: number } | null,
  natural: { width: number; height: number },
  area: SimulatorArea,
): SimulatorCaptureBox | null;
export function simulatorScreenComments(
  hooks: {
    post(message: unknown): void;
    stage: { getBoundingClientRect(): { left: number; top: number } };
    geometry(): { left: number; top: number; width: number; height: number; rawWidth: number; rotation: number } | null;
    showing(): boolean;
    /** The elements that may show the frame, in order: the first one not hidden is captured. */
    media: (CanvasImageSource & { hidden: boolean })[];
  },
  captureBoxFor: typeof simulatorCaptureBox,
): { report(geometry: { left: number; top: number; width: number; height: number } | null): void };
