const DUO_SCREENS = { closed: 1, open: 3, tent: 1 };
const POSE_ANGLES = { closed: 0, open: 180, book: 90, laptop: 90, tent: 80 };
const sameHingeAngle = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.01;
// The simulator animates its hinge at about 15° a second and rests near, not on, a pose's nominal angle (Book at 85.4°).
const HINGE_REST_TOLERANCE = 10;
const physicalOf = (config) => config?.physicalOrientation?.replaceAll("_", "-");

/**
 * One Duo pose or hinge change, from the command until the simulator shows its result: input stays off until the
 * native panel reports the change, the hinge stops moving and fresh pixels arrive. `read()` returns the channel's
 * `{ state, config }`; `discardMedia()` drops stale frames and returns the sequences to wait past.
 */
function createDuoDisplay({ options, fail, discardMedia, read }) {
  let change = null;
  const clear = () => {
    clearTimeout(change?.timer);
    change = null;
  };
  const arm = () => {
    clearTimeout(change.timer);
    const idle = options.displayTimeoutMs ?? 7000;
    change.timer = setTimeout(
      () => fail("Simulator display did not settle. Reopen the viewer to retry."),
      Math.max(0, Math.min(idle, change.deadline - Date.now())),
    );
  };
  const quiet = () => Date.now() - change.observedAt >= change.settleMs && Date.now() - change.geometryAt >= (options.displayQuietMs ?? 350);
  const check = () => {
    const { state, config } = read();
    if (!change?.acknowledged || !config) return;
    const observed = config.observedDeviceState;
    const moving = Number.isFinite(observed?.hingeAngle) && !sameHingeAngle(observed.hingeAngle, change.observedAngle);
    if (moving) {
      change.observedAngle = observed.hingeAngle;
      change.movedAt = Date.now();
      arm();
    }
    const posed =
      sameHingeAngle(state.hingeAngle, change.angle) &&
      (!change.pose || state.hingePose === change.pose) &&
      (!observed || (Math.abs(observed.hingeAngle - change.angle) <= HINGE_REST_TOLERANCE && (!change.physical || physicalOf(observed) === change.physical)));
    const panelled = change.screenId === undefined || config.screenId === change.screenId;
    change.panelOnly = posed && !panelled;
    if (!posed || !panelled) {
      change.confirmed = change.painted = false;
      change.observedAt = change.geometry = null;
      return;
    }
    change.confirmed = true;
    if (moving || change.observedAt == null) change.observedAt = Date.now();
    const geometry = `${config.screenId}:${state.width}:${state.height}:${state.orientation}`;
    if (change.geometry !== geometry) {
      change.geometry = geometry;
      change.geometryAt = Date.now();
      change.after = discardMedia();
      change.painted = false;
    }
  };
  const settle = () => {
    // A hinge at rest without the expected panel switch (Open from a partial angle keeps the cover) is the simulator's
    // answer: show the panel it chose rather than wait for one that is not coming.
    if (change?.panelOnly && Date.now() - change.movedAt >= (options.displayRestMs ?? 2500)) {
      change.screenId = undefined;
      arm();
      check();
    }
    if (change?.confirmed && change.painted && quiet()) clear();
  };
  return {
    get pending() {
      return !!change;
    },
    clear,
    check,
    settle,
    begin(event) {
      const { state, config } = read();
      const physical = event.kind === "pose" ? (event.pose === "tent" ? "facedown" : event.pose === "laptop" ? "landscape-left" : "portrait") : null;
      const angle = event.kind === "hinge" ? event.angle : POSE_ANGLES[event.pose];
      const screenId = event.kind === "pose" ? DUO_SCREENS[event.pose] : angle === 0 ? 1 : angle === 180 ? 3 : undefined;
      const unchanged =
        sameHingeAngle(state.hingeAngle, angle) &&
        (screenId === undefined || screenId === config?.screenId) &&
        (!physical || (physical === physicalOf(config) && state.hingePose === event.pose));
      change = {
        angle,
        pose: event.kind === "pose" ? event.pose : null,
        physical,
        screenId,
        // Rotation may follow panel activation, and its final orientation is not fixed by the command.
        settleMs: unchanged ? 0 : (options.displaySettleMs ?? 1500),
        observedAngle: config?.observedDeviceState?.hingeAngle,
        movedAt: Date.now(),
        deadline: Date.now() + (options.displayDeadlineMs ?? 30000),
      };
      arm();
      discardMedia();
    },
    acknowledge() {
      if (change) change.acknowledged = true;
      check();
    },
    painted(frame, format) {
      if (frame && change?.confirmed && quiet() && frame.sequence > (change.after?.[format === "video/avcc" ? "video" : "image"] ?? 0)) change.painted = true;
      settle();
    },
  };
}

module.exports = { createDuoDisplay };
