import { animate, cancelFrame, frame, type AnimationPlaybackControls } from "motion";

// A ball-shaped hole in a black layer that covers the whole page. Through the
// hole you see the site; everywhere else is black. Ported from the "anima"
// prototype, then adapted to sit on top of a real, scrollable page.
//
// The page starts fully open: the hole covers the whole screen, the site works
// as normal (links, scrolling), and the black layer lets every event through.
// Pressing anywhere that isn't a link closes the black in around the press and
// forms the ball under your finger. From then on:
//   - drag and throw the ball; it's heavy, and heavier the bigger it is
//   - tap it to stop it, tap again to let it drift (it never crawls)
//   - tap a link inside the ball to follow it
//   - scroll with a wheel or trackpad: the page moves under the spotlight
//   - touch: pinch to resize; spread fast and let go to spring it open again
//   - mouse: click outside the ball, or press Escape, to open it again
//
// The movement is a small 2D sim run on Motion's frame loop; Motion springs
// handle the size, the opening and closing, and the press squeeze.

const BLACK = "#181818"; // the overlay; chosen so the spotlight stands out

const BALL = {
  baseRadius: (min: number) => clamp(min * 0.16, 72, 190),
  minRadius: 24,
  grabStiffness: 900, // the pull is always the same: only the ball's weight changes
  recoverRate: 6, // how quickly a slow ball (just let go, or un-stopped) gets back up to speed
};

type Feel = {
  grabDamping: number; // damping ratio of the drag spring
  pointerFollow: number; // how much the drag spring rides along with the pointer
  maxSpeed: number;
  settleRate: number; // how quickly a throw bleeds back down to cruise speed
  cruiseSpeed: number; // px/s it drifts at when left alone
  wander: number; // how much its heading drifts while floating
};

// How the ball feels at three sizes; sizes in between are blended.
//   light: about a third of its normal size
//   heavy: its normal size
//   huge:  about twice its normal size and up
const FEEL: Record<"light" | "heavy" | "huge", Feel> = {
  light: { grabDamping: 0.7, pointerFollow: 0.75, maxSpeed: 5000, settleRate: 0.55, cruiseSpeed: 200, wander: 0.9 },
  heavy: { grabDamping: 0.85, pointerFollow: 0.45, maxSpeed: 1600, settleRate: 0.9, cruiseSpeed: 140, wander: 0.35 },
  huge: { grabDamping: 0.92, pointerFollow: 0.3, maxSpeed: 900, settleRate: 1.2, cruiseSpeed: 110, wander: 0.2 },
};
const HEAVY_MASS = 10; // mass at normal size
const MASS_MIN = 0.5;
const MASS_MAX = 100;

// Mass grows with area (r²): half the size is a quarter of the weight. Pulled
// by the same spring, a lighter ball snaps to the pointer and flies off with a
// flick; a heavier one lags and needs a long, fast drag to build up speed.
function feelFor(r: number, baseR: number) {
  const mass = clamp(HEAVY_MASS * (r / baseR) ** 2, MASS_MIN, MASS_MAX);
  // 0 = light, 1 = heavy, 2 = huge, on a log scale of mass.
  const t = clamp(Math.log10(mass), 0, 2);
  const [a, b, f] = t <= 1 ? [FEEL.light, FEEL.heavy, t] : [FEEL.heavy, FEEL.huge, t - 1];
  const feel = { mass } as Feel & { mass: number; minSpeed: number };
  for (const key of Object.keys(a) as (keyof Feel)[]) feel[key] = lerp(a[key], b[key], f);
  feel.minSpeed = feel.cruiseSpeed * 0.8; // never crawls, whatever its size
  return feel;
}

// The squeeze when you press the ball (visual only).
const SQUEEZE = {
  scale: 0.88,
  press: { visualDuration: 0.35, bounce: 0 },
  release: { visualDuration: 0.5, bounce: 0.3 },
};

// The black closing in around your finger as the ball forms.
const FORM_SPRING = { visualDuration: 0.35, bounce: 0.2 };
const REVEAL_SPRING = { stiffness: 110, damping: 20 };
const COLLAPSE_SPRING = { stiffness: 220, damping: 20 };

const WALL_RESTITUTION = 0.86;
const SUBSTEPS = 4;
const MAX_FRAME_DT = 1 / 30;

// A tap is a short press that barely moves.
const TAP_MAX_MS = 250;
const TAP_MAX_MOVE = 10;

// A ball placed by a press, or tapped while drifting, sits still this long,
// then drifts on its own: a hint that it can move.
const PLACED_PAUSE_MS = 200;

// A touch on the open page that starts moving mostly vertically within this
// long is a scroll, not a press: the forming ball lets go and opens back up.
const SCROLL_INTENT_MS = 150;

// Fingers spreading or closing faster than this (px/s) on release count as fast.
const FAST_PINCH = 700;
// A slow release this close to full coverage still finishes opening.
const REVEAL_SNAP = 0.7;

// Presses on these pass through to the page instead of forming the ball.
const INTERACTIVE = "a, button, input, textarea, select, label, [role='menu'], [role='menuitem']";

type Prop = "r" | "x" | "y" | "scale";
type Point = { x: number; y: number };

type Grab = {
  pointerId: number;
  pointerType: string;
  offsetX: number;
  offsetY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  lastTime: number;
  downTime: number;
  downX: number;
  downY: number;
  moved: boolean;
  wasStopped: boolean;
  heading: number; // direction it was drifting when pressed (radians)
  fromOpenPage: boolean; // started on the open page (not on the black layer)
  decided: boolean; // for touches on the open page: press or scroll?
};

type Pinch = {
  ids: number[];
  startDist: number;
  startMidX: number;
  startMidY: number;
  startR: number;
  startX: number;
  startY: number;
  lastDist: number;
  lastTime: number;
  spreadVel: number; // px/s the fingers move apart (negative: together)
  radiusVel: number; // px/s the radius is changing
};

export type Light = { x: number; y: number; radius: number; speed: number; open: boolean };

export function startBall(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  let width = 0;
  let height = 0;

  const angle = Math.random() * Math.PI * 2;
  const ball = {
    x: 0,
    y: 0,
    vx: Math.cos(angle) * FEEL.heavy.cruiseSpeed,
    vy: Math.sin(angle) * FEEL.heavy.cruiseSpeed,
    r: 0,
    baseR: 0,
    turn: 0,
    scale: 1,
    grabbed: false,
    stopped: true,
    revealed: true, // starts fully open
    forming: false, // closing in around the finger
    releaseVx: 0,
    releaseVy: 0,
    releaseLoose: false, // let go mid-form with a drag: drift off when formed
    wakeAt: 0, // when a paused ball starts drifting (performance.now ms); 0 = never
    wakeHeading: null as number | null, // direction to resume in; null = any
  };

  // ---------- Motion springs on ball properties ----------

  const anims: Partial<Record<Prop, AnimationPlaybackControls | null>> = {};

  function springTo(prop: Prop, to: number, options: object = {}, onDone?: () => void) {
    stopAnim(prop);
    const control: AnimationPlaybackControls = animate(ball[prop], to, {
      type: "spring",
      // Pixel values can rest within half a pixel; scale needs to be precise.
      restDelta: prop === "scale" ? 0.001 : 0.5,
      ...options,
      onUpdate: (v: number) => (ball[prop] = v),
      onComplete: () => {
        if (anims[prop] !== control) return;
        anims[prop] = null;
        onDone?.();
      },
    });
    anims[prop] = control;
  }

  function stopAnim(...props: Prop[]) {
    for (const prop of props) {
      // Forget it before stopping, so a stopped spring never counts as finished.
      const control = anims[prop];
      anims[prop] = null;
      control?.stop();
    }
  }

  // ---------- geometry ----------

  const fitRadius = () => Math.min(width, height) / 2;

  const coverRadius = () =>
    Math.hypot(Math.max(ball.x, width - ball.x), Math.max(ball.y, height - ball.y)) + 4;

  // Inside the viewport while it fits, spanning it once it's bigger; the two
  // rules meet at the center, so growing past the edges never makes it jump.
  function boundCenter(x: number, y: number, r: number): Point {
    return {
      x: clamp(x, Math.min(r, width - r), Math.max(r, width - r)),
      y: clamp(y, Math.min(r, height - r), Math.max(r, height - r)),
    };
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const prevBase = ball.baseR;
    ball.baseR = BALL.baseRadius(Math.min(width, height));

    if (ball.forming) {
      ball.forming = false;
      ball.stopped = ball.grabbed;
    }
    if (ball.revealed) {
      stopAnim("r");
      ball.r = coverRadius();
      return;
    }
    stopAnim("r", "x", "y");
    ball.r = prevBase
      ? clamp((ball.r * ball.baseR) / prevBase, BALL.minRadius, fitRadius())
      : ball.baseR;
    Object.assign(ball, boundCenter(ball.x, ball.y, ball.r));
  }

  resize();
  ball.x = width / 2;
  ball.y = height / 2;
  ball.r = coverRadius();

  // ---------- open / form / collapse ----------

  function reveal(velocity = 0) {
    ball.wakeAt = 0;
    ball.revealed = true;
    ball.stopped = true;
    ball.forming = false;
    stopAnim("x", "y");
    // Launched at the speed the fingers were spreading.
    springTo("r", coverRadius(), { ...REVEAL_SPRING, velocity: Math.max(velocity, 0) });
  }

  function shrinkTo(targetR: number, velocity = 0) {
    ball.wakeAt = 0;
    ball.revealed = false;
    ball.stopped = true;
    const to = boundCenter(ball.x, ball.y, targetR);
    springTo("r", targetR, { ...COLLAPSE_SPRING, velocity: Math.min(velocity, 0) });
    springTo("x", to.x, COLLAPSE_SPRING);
    springTo("y", to.y, COLLAPSE_SPRING);
  }

  // Centre the hole on the press (still covering everything, so nothing
  // visibly moves) and spring it closed down to a ball.
  function formAround(p: Point) {
    stopAnim("r", "x", "y");
    Object.assign(ball, boundCenter(p.x, p.y, ball.baseR));
    ball.r = Math.max(ball.r, coverRadius());
    ball.vx = 0;
    ball.vy = 0;
    ball.revealed = false;
    ball.forming = true;
    ball.stopped = true;
    springTo("r", ball.baseR, FORM_SPRING, finishForming);
  }

  function finishForming() {
    ball.forming = false;
    if (ball.grabbed && grab) {
      ball.vx = grab.vx;
      ball.vy = grab.vy;
    } else {
      ball.stopped = !ball.releaseLoose;
      if (ball.stopped) ball.wakeAt = performance.now() + PLACED_PAUSE_MS;
      ball.vx = ball.releaseVx;
      ball.vy = ball.releaseVy;
    }
    ball.releaseVx = ball.releaseVy = 0;
    ball.releaseLoose = false;
  }

  // ---------- pointer input ----------

  const touches = new Map<number, Point>();
  let grab: Grab | null = null;
  let pinch: Pinch | null = null;
  let pinchLeftovers = false; // a pinch ended but a finger is still down

  function pointerPos(event: PointerEvent | MouseEvent): Point {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  const canGrab = () => !ball.revealed && !anims.r && ball.r <= fitRadius() + 0.5;
  const hitsBall = (p: Point) => Math.hypot(p.x - ball.x, p.y - ball.y) <= ball.r;

  /** The page element under a point, looking through the black layer. */
  function pageElementAt(x: number, y: number) {
    const prev = canvas.style.pointerEvents;
    canvas.style.pointerEvents = "none";
    const el = document.elementFromPoint(x, y);
    canvas.style.pointerEvents = prev;
    return el;
  }

  // One listener on the window: while the page is open the black layer lets
  // events through, so presses land on the page itself.
  function onPointerDown(event: PointerEvent) {
    // Right-click (or Ctrl-click on a Mac): the page's own context menu.
    const contextClick =
      event.button === 2 || (event.button === 0 && event.ctrlKey && event.pointerType === "mouse");
    if (contextClick) {
      if (event.target === canvas) passContextMenu();
      return;
    }
    if (event.button > 0) return; // primary button / touch / pen only
    const p = pointerPos(event);
    const onCanvas = event.target === canvas;
    const open = ball.revealed && !anims.r;

    if (!onCanvas && !open) return;
    if (!onCanvas && (event.target as Element | null)?.closest?.(INTERACTIVE)) return;

    if (event.pointerType === "touch") {
      touches.set(event.pointerId, p);
      if (touches.size === 2 && !pinch && !pinchLeftovers) {
        beginPinch();
        return;
      }
    }
    if (pinch || pinchLeftovers || grab) return;

    const fromOpenPage = ball.revealed;
    if (fromOpenPage) {
      formAround(p);
      if (event.pointerType !== "touch") event.preventDefault(); // no text selection
    } else if (!canGrab() || !hitsBall(p)) {
      // With a mouse, clicking the black around the ball opens the page back up.
      if (event.pointerType === "mouse" && onCanvas && canGrab()) {
        event.preventDefault();
        reveal();
      }
      return;
    }

    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Not capturable (e.g. already released): the window listeners still see it.
    }
    stopAnim("x", "y");
    ball.wakeAt = 0; // any press cancels a pending wake-up
    ball.wakeHeading = null;
    ball.grabbed = true;
    const now = performance.now();
    grab = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      offsetX: ball.x - p.x,
      offsetY: ball.y - p.y,
      x: p.x,
      y: p.y,
      vx: 0,
      vy: 0,
      lastTime: now,
      downTime: now,
      downX: p.x,
      downY: p.y,
      moved: false,
      wasStopped: ball.stopped,
      heading: Math.atan2(ball.vy, ball.vx),
      fromOpenPage,
      decided: event.pointerType !== "touch" || !fromOpenPage,
    };
    springTo("scale", SQUEEZE.scale, SQUEEZE.press);
    updateCursor(p);
  }

  function onPointerMove(event: PointerEvent) {
    const p = pointerPos(event);
    if (event.pointerType === "mouse") mouse = p;
    if (touches.has(event.pointerId)) touches.set(event.pointerId, p);

    if (pinch) {
      if (pinch.ids.includes(event.pointerId)) updatePinch();
      return;
    }

    if (grab && grab.pointerId === event.pointerId) {
      const now = performance.now();
      const dt = Math.max((now - grab.lastTime) / 1000, 1 / 240);
      grab.vx = lerp(grab.vx, (p.x - grab.x) / dt, 0.5);
      grab.vy = lerp(grab.vy, (p.y - grab.y) / dt, 0.5);
      grab.x = p.x;
      grab.y = p.y;
      grab.lastTime = now;
      if (Math.hypot(p.x - grab.downX, p.y - grab.downY) > TAP_MAX_MOVE) grab.moved = true;
      return;
    }

    if (event.target === canvas) updateCursor(p);
  }

  // On the open page the browser owns touch scrolling, so the first move of a
  // touch decides: a quick, mostly vertical swipe is a scroll (let it scroll
  // and open the ball back up); anything else holds the ball (block the scroll).
  function onTouchMove(event: TouchEvent) {
    if (pinch) {
      event.preventDefault();
      return;
    }
    if (!grab || grab.pointerType !== "touch" || !grab.fromOpenPage) return;
    if (!grab.decided) {
      grab.decided = true;
      const t = event.changedTouches[0];
      const dx = t.clientX - grab.downX;
      const dy = t.clientY - grab.downY;
      if (performance.now() - grab.downTime < SCROLL_INTENT_MS && Math.abs(dy) > Math.abs(dx)) {
        abandonGrab();
        reveal();
        return;
      }
    }
    event.preventDefault();
  }

  function onPointerEnd(event: PointerEvent) {
    touches.delete(event.pointerId);

    if (pinch && pinch.ids.includes(event.pointerId)) endPinch();
    if (pinchLeftovers && touches.size === 0) pinchLeftovers = false;

    if (grab && grab.pointerId === event.pointerId) {
      // The browser took the touch over (it started scrolling): open back up.
      if (event.type === "pointercancel" && grab.fromOpenPage && ball.forming) {
        abandonGrab();
        reveal();
      } else {
        endGrab(event);
      }
    }
  }

  function abandonGrab() {
    ball.grabbed = false;
    springTo("scale", 1, SQUEEZE.release);
    grab = null;
  }

  function endGrab(event: PointerEvent) {
    if (!grab) return;
    const isTap = !grab.moved && performance.now() - grab.downTime < TAP_MAX_MS;
    ball.grabbed = false;
    springTo("scale", 1, SQUEEZE.release);

    // The press that formed the ball only ever places it: it lands under the
    // pointer wherever that is let go, however the pointer moved, and never
    // gets thrown. Throwing takes a fresh press on the formed ball.
    const placed = grab.fromOpenPage;

    if (ball.forming) {
      // Let go before it finished closing: finishForming stops it in place,
      // or sets it loose if it was dragged.
      ball.releaseLoose = !placed;
      ball.releaseVx = placed ? 0 : grab.vx;
      ball.releaseVy = placed ? 0 : grab.vy;
    } else if (placed) {
      ball.stopped = true;
      ball.wakeAt = performance.now() + PLACED_PAUSE_MS;
      ball.vx = 0;
      ball.vy = 0;
    } else if (isTap) {
      // A tap on a link inside the ball follows it. Otherwise a tap on a
      // drifting ball pauses it briefly, then it carries on the way it was
      // going; a tap on a still ball sets it drifting.
      const link = !grab.fromOpenPage
        ? pageElementAt(event.clientX, event.clientY)?.closest("a")
        : null;
      if (link) {
        ball.stopped = grab.wasStopped;
        link.click();
      } else {
        ball.vx = 0;
        ball.vy = 0;
        ball.stopped = !grab.wasStopped;
        if (ball.stopped) {
          ball.wakeAt = performance.now() + PLACED_PAUSE_MS;
          ball.wakeHeading = grab.heading;
        }
      }
    } else {
      ball.stopped = false; // a drag: it keeps its velocity (a throw)
    }
    grab = null;
  }

  // ---------- pinch ----------

  function fingers(pinch: Pinch) {
    const a = touches.get(pinch.ids[0])!;
    const b = touches.get(pinch.ids[1])!;
    return {
      dist: Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  }

  function beginPinch() {
    if (grab) {
      ball.grabbed = false;
      grab = null;
    }
    springTo("scale", 1, { stiffness: 500, damping: 30 });
    stopAnim("r", "x", "y");
    ball.wakeAt = 0;
    ball.forming = false;
    ball.revealed = false;
    ball.stopped = true;
    ball.vx = 0;
    ball.vy = 0;

    const ids = [...touches.keys()].slice(0, 2);
    const a = touches.get(ids[0])!;
    const b = touches.get(ids[1])!;
    const dist = Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1);
    pinch = {
      ids,
      startDist: dist,
      startMidX: (a.x + b.x) / 2,
      startMidY: (a.y + b.y) / 2,
      startR: ball.r,
      startX: ball.x,
      startY: ball.y,
      lastDist: dist,
      lastTime: performance.now(),
      spreadVel: 0,
      radiusVel: 0,
    };
  }

  function updatePinch() {
    if (!pinch) return;
    const f = fingers(pinch);
    const now = performance.now();
    const dt = Math.max((now - pinch.lastTime) / 1000, 1 / 240);

    // The ball follows the midpoint of the fingers.
    Object.assign(
      ball,
      boundCenter(
        pinch.startX + (f.midX - pinch.startMidX),
        pinch.startY + (f.midY - pinch.startMidY),
        ball.r,
      ),
    );

    const r = clamp((pinch.startR * f.dist) / pinch.startDist, BALL.minRadius, coverRadius() * 1.1);
    pinch.spreadVel = lerp(pinch.spreadVel, (f.dist - pinch.lastDist) / dt, 0.4);
    pinch.radiusVel = lerp(pinch.radiusVel, (r - ball.r) / dt, 0.4);
    ball.r = r;

    pinch.lastDist = f.dist;
    pinch.lastTime = now;
  }

  function endPinch() {
    if (!pinch) return;
    // Fingers that stopped before lifting carry no speed.
    const idle = performance.now() - pinch.lastTime > 80;
    const spread = idle ? 0 : pinch.spreadVel;
    const radiusVel = idle ? 0 : pinch.radiusVel;
    pinch = null;
    pinchLeftovers = touches.size > 0;

    if (spread > FAST_PINCH) {
      reveal(radiusVel);
    } else if (spread < -FAST_PINCH && ball.r > ball.baseR) {
      shrinkTo(ball.baseR, radiusVel);
    } else if (ball.r > fitRadius()) {
      if (ball.r >= coverRadius() * REVEAL_SNAP) reveal(radiusVel);
      else shrinkTo(fitRadius(), radiusVel);
    }
  }

  // The last mouse position, so the cursor can be kept right every frame as
  // the ball drifts under (or away from) a pointer that isn't moving.
  let mouse: Point | null = null;

  function updateCursor(p: Point) {
    const cursor = grab ? "grabbing" : canGrab() && hitsBall(p) ? "grab" : "default";
    if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  }

  // The context menu belongs to the page: let the black layer stop catching
  // events until the menu has been asked for, so it opens for whatever is
  // underneath (a link, text, the page) instead of for the canvas.
  let contextPass = false;
  let contextTimer = 0;
  function passContextMenu() {
    contextPass = true;
    canvas.style.pointerEvents = "none";
    window.clearTimeout(contextTimer);
    contextTimer = window.setTimeout(endContextPass, 1000); // in case no menu comes
  }
  function endContextPass() {
    window.clearTimeout(contextTimer);
    contextPass = false;
  }
  function onContextMenu() {
    if (contextPass) window.setTimeout(endContextPass, 0);
  }

  // ---------- other ways in and out ----------

  // While the black is down, wheel and trackpad scrolling still move the page,
  // which slides under the spotlight.
  function onWheel(event: WheelEvent) {
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
    window.scrollBy(event.deltaX * unit, event.deltaY * unit);
  }

  // No pinch with a mouse: click outside the ball or press Escape to open up.
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && !ball.revealed) reveal();
  }

  // Keep the browser's own pinch-zoom from fighting the ball's pinch.
  const preventGesture = (event: Event) => {
    if (!ball.revealed || pinch) event.preventDefault();
  };

  window.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerEnd);
  window.addEventListener("pointercancel", onPointerEnd);
  window.addEventListener("touchmove", onTouchMove, { passive: false });
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("contextmenu", onContextMenu, true);
  document.addEventListener("gesturestart", preventGesture);
  canvas.addEventListener("wheel", onWheel, { passive: true });
  window.addEventListener("resize", resize);

  // ---------- simulation ----------

  function applyDrag(dt: number, feel: ReturnType<typeof feelFor>) {
    if (!grab) return;
    if (performance.now() - grab.lastTime > 40) {
      grab.vx *= 0.8;
      grab.vy *= 0.8;
    }
    const k = BALL.grabStiffness;
    const c = 2 * feel.grabDamping * Math.sqrt(k * feel.mass);
    const fx = k * (grab.x + grab.offsetX - ball.x) - c * (ball.vx - feel.pointerFollow * grab.vx);
    const fy = k * (grab.y + grab.offsetY - ball.y) - c * (ball.vy - feel.pointerFollow * grab.vy);
    ball.vx += (fx / feel.mass) * dt;
    ball.vy += (fy / feel.mass) * dt;
  }

  function applyFloat(dt: number, feel: ReturnType<typeof feelFor>) {
    let speed = Math.hypot(ball.vx, ball.vy);
    if (speed < 0.001) {
      const a = Math.random() * Math.PI * 2;
      ball.vx = Math.cos(a);
      ball.vy = Math.sin(a);
      speed = 1;
    }
    // Faster than cruise: glide down gently. Slower: pick back up quickly.
    const rate = speed > feel.cruiseSpeed ? feel.settleRate : BALL.recoverRate;
    let target = feel.cruiseSpeed + (speed - feel.cruiseSpeed) * Math.exp(-rate * dt);
    target = Math.max(target, feel.minSpeed);

    ball.turn += (Math.random() - 0.5) * feel.wander * 6 * dt;
    ball.turn *= Math.exp(-0.8 * dt);
    ball.turn = clamp(ball.turn, -feel.wander, feel.wander);
    const heading = Math.atan2(ball.vy, ball.vx) + ball.turn * dt;

    ball.vx = Math.cos(heading) * target;
    ball.vy = Math.sin(heading) * target;
  }

  function collideWalls() {
    const { r } = ball;
    if (ball.x < r) {
      ball.x = r;
      if (ball.vx < 0) ball.vx = -ball.vx * WALL_RESTITUTION;
    } else if (ball.x > width - r) {
      ball.x = width - r;
      if (ball.vx > 0) ball.vx = -ball.vx * WALL_RESTITUTION;
    }
    if (ball.y < r) {
      ball.y = r;
      if (ball.vy < 0) ball.vy = -ball.vy * WALL_RESTITUTION;
    } else if (ball.y > height - r) {
      ball.y = height - r;
      if (ball.vy > 0) ball.vy = -ball.vy * WALL_RESTITUTION;
    }
  }

  function step(dt: number) {
    if (ball.forming) {
      // Closing in: stay centred on the pointer the whole way. It is kept on
      // screen for the size it is closing to, never its current size: bounding
      // the huge hole would drag it toward the middle of the page mid-close.
      // Let go early, it closes where it was placed.
      ball.vx = 0;
      ball.vy = 0;
      if (grab) Object.assign(ball, boundCenter(grab.x, grab.y, ball.baseR));
      return;
    }
    const feel = feelFor(ball.r, ball.baseR);
    if (ball.grabbed) {
      applyDrag(dt, feel);
    } else if (ball.stopped && !(ball.wakeAt && performance.now() >= ball.wakeAt)) {
      ball.vx = 0;
      ball.vy = 0;
      return;
    } else {
      // Waking from a pause picks a random heading and eases up to cruise.
      if (ball.stopped) {
        ball.stopped = false;
        ball.wakeAt = 0;
        if (ball.wakeHeading !== null) {
          // A nudge the way it was going; it eases back up to cruise from there.
          ball.vx = Math.cos(ball.wakeHeading);
          ball.vy = Math.sin(ball.wakeHeading);
          ball.wakeHeading = null;
        }
      }
      applyFloat(dt, feel);
    }

    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > feel.maxSpeed) {
      ball.vx *= feel.maxSpeed / speed;
      ball.vy *= feel.maxSpeed / speed;
    }
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    collideWalls();
  }

  function draw() {
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = BLACK;
    ctx.fillRect(0, 0, width, height);

    const r = ball.r * Math.max(ball.scale, 0);
    if (r > 0) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
    }

    // Fully open: let every event through to the page.
    const passThrough = (ball.revealed && !anims.r) || contextPass ? "none" : "auto";
    if (canvas.style.pointerEvents !== passThrough) canvas.style.pointerEvents = passThrough;
  }

  function tick({ delta }: { delta: number }) {
    const dt = Math.min(delta / 1000, MAX_FRAME_DT);
    const sub = dt / SUBSTEPS;
    for (let i = 0; i < SUBSTEPS; i++) step(sub);
    draw();
    if (mouse && !contextPass && canvas.style.pointerEvents === "auto") updateCursor(mouse);
  }

  frame.update(tick, true);

  return {
    /** Where the hole is right now (CSS px, top-left origin of the viewport). */
    light(): Light {
      return {
        x: ball.x,
        y: ball.y,
        radius: ball.r * Math.max(ball.scale, 0),
        speed: Math.hypot(ball.vx, ball.vy),
        // Fully open (or opening): the page is showing, not a ball.
        open: ball.revealed,
      };
    },
    destroy() {
      cancelFrame(tick);
      stopAnim("r", "x", "y", "scale");
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("contextmenu", onContextMenu, true);
      window.clearTimeout(contextTimer);
      document.removeEventListener("gesturestart", preventGesture);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", resize);
    },
  };
}

function clamp(v: number, min: number, max: number) {
  return Math.min(Math.max(v, min), max);
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
