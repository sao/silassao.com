import { animate, cancelFrame, frame, type AnimationPlaybackControls } from "motion";

const OVERLAY_COLOR = "#181818";

const SPOT = {
  baseRadius: (min: number) => clamp(min * 0.16, 72, 190),
  minRadius: 24,
  grabStiffness: 900,
  recoverRate: 6,
};

type Feel = {
  grabDamping: number;
  pointerFollow: number;
  maxSpeed: number;
  settleRate: number;
  cruiseSpeed: number;
  wander: number;
};

const FEEL: Record<"light" | "heavy" | "huge", Feel> = {
  light: { grabDamping: 0.7, pointerFollow: 0.75, maxSpeed: 5000, settleRate: 0.55, cruiseSpeed: 200, wander: 0.9 },
  heavy: { grabDamping: 0.85, pointerFollow: 0.45, maxSpeed: 1600, settleRate: 0.9, cruiseSpeed: 140, wander: 0.35 },
  huge: { grabDamping: 0.92, pointerFollow: 0.3, maxSpeed: 900, settleRate: 1.2, cruiseSpeed: 110, wander: 0.2 },
};
const HEAVY_MASS = 10;
const MASS_MIN = 0.5;
const MASS_MAX = 100;

function feelFor(r: number, baseR: number) {
  const mass = clamp(HEAVY_MASS * (r / baseR) ** 2, MASS_MIN, MASS_MAX);
  const t = clamp(Math.log10(mass), 0, 2);
  const [a, b, f] = t <= 1 ? [FEEL.light, FEEL.heavy, t] : [FEEL.heavy, FEEL.huge, t - 1];
  const feel = { mass } as Feel & { mass: number; minSpeed: number };
  for (const key of Object.keys(a) as (keyof Feel)[]) feel[key] = lerp(a[key], b[key], f);
  feel.minSpeed = feel.cruiseSpeed * 0.8;
  return feel;
}

const SQUEEZE = {
  scale: 0.88,
  press: { visualDuration: 0.35, bounce: 0 },
  release: { visualDuration: 0.5, bounce: 0.3 },
};

const FORM_SPRING = { visualDuration: 0.35, bounce: 0.2 };
const REVEAL_SPRING = { stiffness: 110, damping: 20 };
const COLLAPSE_SPRING = { stiffness: 220, damping: 20 };

const WALL_RESTITUTION = 0.86;
const SUBSTEPS = 4;
const MAX_FRAME_DT = 1 / 30;

const TAP_MAX_MS = 250;
const TAP_MAX_MOVE = 10;
const PLACED_PAUSE_MS = 200;
const SCROLL_INTENT_MS = 150;
const FAST_PINCH = 700;
const REVEAL_SNAP = 0.7;

const INTERACTIVE = "a, button, input, textarea, select, label, [role='menu'], [role='menuitem']";

type Prop = "r" | "x" | "y" | "scale";
type Mode = "open" | "forming" | "free" | "paused" | "grabbed" | "pinching";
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
  prevMode: "free" | "paused";
  heading: number;
  fromOpenPage: boolean;
  decided: boolean;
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
  spreadVel: number;
  radiusVel: number;
};

export type Light = { x: number; y: number; radius: number; speed: number; open: boolean };

export function startOverlay(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let width = 0;
  let height = 0;
  let drawnOverlay = false;

  const angle = Math.random() * Math.PI * 2;
  const spot = {
    x: 0,
    y: 0,
    vx: Math.cos(angle) * FEEL.heavy.cruiseSpeed,
    vy: Math.sin(angle) * FEEL.heavy.cruiseSpeed,
    r: 0,
    baseR: 0,
    turn: 0,
    scale: 1,
    mode: "open" as Mode,
    wakeAt: 0,
    wakeHeading: null as number | null,
  };

  const anims: Partial<Record<Prop, AnimationPlaybackControls | null>> = {};

  function springTo(prop: Prop, to: number, options: object = {}, onDone?: () => void) {
    stopAnim(prop);
    const transition = reduce
      ? { duration: 0.12, ease: "easeOut" as const }
      : {
          type: "spring" as const,
          restDelta: prop === "scale" ? 0.001 : 0.5,
          ...options,
        };
    const control: AnimationPlaybackControls = animate(spot[prop], to, {
      ...transition,
      onUpdate: (v: number) => (spot[prop] = v),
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
      // Detach before stopping so cancelled springs never fire onDone.
      const control = anims[prop];
      anims[prop] = null;
      control?.stop();
    }
  }

  const fitRadius = () => Math.min(width, height) / 2;

  const coverRadius = () =>
    Math.hypot(Math.max(spot.x, width - spot.x), Math.max(spot.y, height - spot.y)) + 4;

  // Inside the viewport while it fits, spanning it once larger; the two rules
  // meet at the center so growing past the edges never jumps.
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
    drawnOverlay = false;

    const prevBase = spot.baseR;
    spot.baseR = SPOT.baseRadius(Math.min(width, height));

    if (spot.mode === "forming") {
      spot.mode = grab ? "grabbed" : reduce ? "paused" : "free";
    }
    if (spot.mode === "open") {
      stopAnim("r");
      spot.r = coverRadius();
      return;
    }
    stopAnim("r", "x", "y");
    spot.r = prevBase
      ? clamp((spot.r * spot.baseR) / prevBase, SPOT.minRadius, fitRadius())
      : spot.baseR;
    Object.assign(spot, boundCenter(spot.x, spot.y, spot.r));
  }

  const touches = new Map<number, Point>();
  let grab: Grab | null = null;
  let pinch: Pinch | null = null;
  let pinchLeftovers = false;

  resize();
  spot.x = width / 2;
  spot.y = height / 2;
  spot.r = coverRadius();

  function scheduleWake(heading: number | null = null) {
    spot.mode = "paused";
    spot.vx = 0;
    spot.vy = 0;
    spot.wakeAt = reduce ? 0 : performance.now() + PLACED_PAUSE_MS;
    spot.wakeHeading = heading;
  }

  function reveal(velocity = 0) {
    spot.wakeAt = 0;
    spot.wakeHeading = null;
    spot.mode = "open";
    stopAnim("x", "y");
    springTo("r", coverRadius(), { ...REVEAL_SPRING, velocity: Math.max(velocity, 0) });
  }

  function shrinkTo(targetR: number, velocity = 0) {
    spot.wakeAt = 0;
    spot.wakeHeading = null;
    spot.mode = "paused";
    const to = boundCenter(spot.x, spot.y, targetR);
    // Once it has settled at its new size, pause then drift, as after a press.
    springTo("r", targetR, { ...COLLAPSE_SPRING, velocity: Math.min(velocity, 0) }, () =>
      scheduleWake(),
    );
    springTo("x", to.x, COLLAPSE_SPRING);
    springTo("y", to.y, COLLAPSE_SPRING);
  }

  function formAround(p: Point) {
    stopAnim("r", "x", "y");
    Object.assign(spot, boundCenter(p.x, p.y, spot.baseR));
    spot.r = Math.max(spot.r, coverRadius());
    spot.vx = 0;
    spot.vy = 0;
    spot.wakeAt = 0;
    spot.wakeHeading = null;
    spot.mode = "forming";
    springTo("r", spot.baseR, FORM_SPRING, finishForming);
  }

  function finishForming() {
    if (grab) {
      spot.mode = "grabbed";
      spot.vx = grab.vx;
      spot.vy = grab.vy;
    } else {
      scheduleWake();
    }
  }

  const canGrab = () =>
    spot.mode !== "open" &&
    spot.mode !== "forming" &&
    spot.mode !== "pinching" &&
    !anims.r &&
    spot.r <= fitRadius() + 0.5;

  const hitsSpot = (p: Point) => Math.hypot(p.x - spot.x, p.y - spot.y) <= spot.r;

  function pageElementAt(x: number, y: number) {
    const prev = canvas.style.pointerEvents;
    canvas.style.pointerEvents = "none";
    const el = document.elementFromPoint(x, y);
    canvas.style.pointerEvents = prev;
    return el;
  }

  function onPointerDown(event: PointerEvent) {
    const contextClick =
      event.button === 2 || (event.button === 0 && event.ctrlKey && event.pointerType === "mouse");
    if (contextClick) {
      if (event.target === canvas) passContextMenu();
      return;
    }
    if (event.button > 0) return;

    const p: Point = { x: event.clientX, y: event.clientY };
    const onCanvas = event.target === canvas;
    const isIdleOpen = spot.mode === "open" && !anims.r;

    if (!onCanvas && !isIdleOpen) return;
    if (!onCanvas && (event.target as Element | null)?.closest?.(INTERACTIVE)) return;

    if (event.pointerType === "touch") {
      touches.set(event.pointerId, p);
      if (touches.size === 2 && !pinch && !pinchLeftovers) {
        beginPinch();
        return;
      }
    }
    if (pinch || pinchLeftovers || grab) return;

    const fromOpenPage = spot.mode === "open";
    const prevMode: "free" | "paused" = spot.mode === "free" ? "free" : "paused";
    const heading = Math.atan2(spot.vy, spot.vx);

    if (fromOpenPage) {
      formAround(p);
      if (event.pointerType !== "touch") event.preventDefault();
    } else if (!canGrab() || !hitsSpot(p)) {
      if (event.pointerType === "mouse" && onCanvas && canGrab()) {
        event.preventDefault();
        reveal();
      }
      return;
    } else {
      spot.mode = "grabbed";
    }

    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Window listeners still receive events if capture is unavailable.
    }
    stopAnim("x", "y");
    spot.wakeAt = 0;
    spot.wakeHeading = null;
    const now = performance.now();
    grab = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      offsetX: spot.x - p.x,
      offsetY: spot.y - p.y,
      x: p.x,
      y: p.y,
      vx: 0,
      vy: 0,
      lastTime: now,
      downTime: now,
      downX: p.x,
      downY: p.y,
      moved: false,
      prevMode,
      heading,
      fromOpenPage,
      decided: event.pointerType !== "touch" || !fromOpenPage,
    };
    springTo("scale", SQUEEZE.scale, SQUEEZE.press);
    updateCursor(p);
  }

  function onPointerMove(event: PointerEvent) {
    const p: Point = { x: event.clientX, y: event.clientY };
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

  // On the open page the browser owns touch scrolling; treat an early, mostly
  // vertical swipe as a scroll and yield back to native scrolling.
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
      if (event.type === "pointercancel" && grab.fromOpenPage && spot.mode === "forming") {
        abandonGrab();
        reveal();
      } else {
        endGrab(event);
      }
    }
  }

  function abandonGrab() {
    springTo("scale", 1, SQUEEZE.release);
    grab = null;
  }

  function endGrab(event: PointerEvent) {
    if (!grab) return;
    const isTap = !grab.moved && performance.now() - grab.downTime < TAP_MAX_MS;
    const placed = grab.fromOpenPage;
    const prevMode = grab.prevMode;
    const heading = grab.heading;
    grab = null;
    springTo("scale", 1, SQUEEZE.release);

    if (spot.mode === "forming") {
      return;
    }
    if (placed) {
      scheduleWake();
    } else if (isTap) {
      const link = pageElementAt(event.clientX, event.clientY)?.closest("a");
      if (link) {
        spot.mode = prevMode;
        link.click();
      } else if (prevMode === "free") {
        scheduleWake(heading);
      } else {
        spot.vx = 0;
        spot.vy = 0;
        spot.mode = reduce ? "paused" : "free";
      }
    } else if (reduce) {
      spot.vx = 0;
      spot.vy = 0;
      spot.mode = "paused";
    } else {
      spot.mode = "free";
    }
  }

  function fingers(p: Pinch) {
    const a = touches.get(p.ids[0])!;
    const b = touches.get(p.ids[1])!;
    return {
      dist: Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  }

  function beginPinch() {
    grab = null;
    springTo("scale", 1, { stiffness: 500, damping: 30 });
    stopAnim("r", "x", "y");
    spot.wakeAt = 0;
    spot.wakeHeading = null;
    spot.mode = "pinching";
    spot.vx = 0;
    spot.vy = 0;

    const ids = [...touches.keys()].slice(0, 2);
    const a = touches.get(ids[0])!;
    const b = touches.get(ids[1])!;
    const dist = Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1);
    pinch = {
      ids,
      startDist: dist,
      startMidX: (a.x + b.x) / 2,
      startMidY: (a.y + b.y) / 2,
      startR: spot.r,
      startX: spot.x,
      startY: spot.y,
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

    Object.assign(
      spot,
      boundCenter(
        pinch.startX + (f.midX - pinch.startMidX),
        pinch.startY + (f.midY - pinch.startMidY),
        spot.r,
      ),
    );

    const r = clamp((pinch.startR * f.dist) / pinch.startDist, SPOT.minRadius, coverRadius() * 1.1);
    pinch.spreadVel = lerp(pinch.spreadVel, (f.dist - pinch.lastDist) / dt, 0.4);
    pinch.radiusVel = lerp(pinch.radiusVel, (r - spot.r) / dt, 0.4);
    spot.r = r;

    pinch.lastDist = f.dist;
    pinch.lastTime = now;
  }

  function endPinch() {
    if (!pinch) return;
    const idle = performance.now() - pinch.lastTime > 80;
    const spread = idle ? 0 : pinch.spreadVel;
    const radiusVel = idle ? 0 : pinch.radiusVel;
    pinch = null;
    pinchLeftovers = touches.size > 0;

    if (spread > FAST_PINCH) {
      reveal(radiusVel);
    } else if (spread < -FAST_PINCH && spot.r > spot.baseR) {
      shrinkTo(spot.baseR, radiusVel);
    } else if (spot.r > fitRadius()) {
      if (spot.r >= coverRadius() * REVEAL_SNAP) reveal(radiusVel);
      else shrinkTo(fitRadius(), radiusVel);
    } else {
      // Resized and let go: pause briefly, then drift, as after a press.
      scheduleWake();
    }
  }

  let mouse: Point | null = null;

  function updateCursor(p: Point) {
    const cursor = grab ? "grabbing" : canGrab() && hitsSpot(p) ? "grab" : "default";
    if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  }

  // Temporarily drop pointer-events on right-click so the browser opens the
  // page's context menu instead of the canvas's.
  let contextPass = false;
  let contextTimer = 0;
  function passContextMenu() {
    contextPass = true;
    canvas.style.pointerEvents = "none";
    window.clearTimeout(contextTimer);
    contextTimer = window.setTimeout(endContextPass, 1000);
  }
  function endContextPass() {
    window.clearTimeout(contextTimer);
    contextPass = false;
  }
  function onContextMenu() {
    if (contextPass) window.setTimeout(endContextPass, 0);
  }

  function onWheel(event: WheelEvent) {
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
    window.scrollBy(event.deltaX * unit, event.deltaY * unit);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && spot.mode !== "open") reveal();
  }

  const preventGesture = (event: Event) => {
    if (spot.mode !== "open" || pinch) event.preventDefault();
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

  function applyDrag(dt: number, feel: ReturnType<typeof feelFor>) {
    if (!grab) return;
    if (performance.now() - grab.lastTime > 40) {
      grab.vx *= 0.8;
      grab.vy *= 0.8;
    }
    const k = SPOT.grabStiffness;
    const c = 2 * feel.grabDamping * Math.sqrt(k * feel.mass);
    const fx = k * (grab.x + grab.offsetX - spot.x) - c * (spot.vx - feel.pointerFollow * grab.vx);
    const fy = k * (grab.y + grab.offsetY - spot.y) - c * (spot.vy - feel.pointerFollow * grab.vy);
    spot.vx += (fx / feel.mass) * dt;
    spot.vy += (fy / feel.mass) * dt;
  }

  function applyFloat(dt: number, feel: ReturnType<typeof feelFor>) {
    let speed = Math.hypot(spot.vx, spot.vy);
    if (speed < 0.001) {
      const a = Math.random() * Math.PI * 2;
      spot.vx = Math.cos(a);
      spot.vy = Math.sin(a);
      speed = 1;
    }
    const rate = speed > feel.cruiseSpeed ? feel.settleRate : SPOT.recoverRate;
    const target = Math.max(
      feel.cruiseSpeed + (speed - feel.cruiseSpeed) * Math.exp(-rate * dt),
      feel.minSpeed,
    );

    spot.turn += (Math.random() - 0.5) * feel.wander * 6 * dt;
    spot.turn *= Math.exp(-0.8 * dt);
    spot.turn = clamp(spot.turn, -feel.wander, feel.wander);
    const heading = Math.atan2(spot.vy, spot.vx) + spot.turn * dt;

    spot.vx = Math.cos(heading) * target;
    spot.vy = Math.sin(heading) * target;
  }

  function collideWalls() {
    const { r } = spot;
    if (spot.x < r) {
      spot.x = r;
      if (spot.vx < 0) spot.vx = -spot.vx * WALL_RESTITUTION;
    } else if (spot.x > width - r) {
      spot.x = width - r;
      if (spot.vx > 0) spot.vx = -spot.vx * WALL_RESTITUTION;
    }
    if (spot.y < r) {
      spot.y = r;
      if (spot.vy < 0) spot.vy = -spot.vy * WALL_RESTITUTION;
    } else if (spot.y > height - r) {
      spot.y = height - r;
      if (spot.vy > 0) spot.vy = -spot.vy * WALL_RESTITUTION;
    }
  }

  function step(dt: number) {
    if (spot.mode === "forming") {
      // Bound by target baseR rather than current radius so the screen-sized
      // closing hole doesn't get pulled toward viewport center mid-close.
      spot.vx = 0;
      spot.vy = 0;
      if (grab) Object.assign(spot, boundCenter(grab.x, grab.y, spot.baseR));
      return;
    }
    if (spot.mode === "open" || spot.mode === "pinching") {
      spot.vx = 0;
      spot.vy = 0;
      return;
    }

    const feel = feelFor(spot.r, spot.baseR);
    if (spot.mode === "grabbed") {
      applyDrag(dt, feel);
    } else if (spot.mode === "paused") {
      if (!spot.wakeAt || performance.now() < spot.wakeAt) {
        spot.vx = 0;
        spot.vy = 0;
        return;
      }
      spot.mode = "free";
      spot.wakeAt = 0;
      if (spot.wakeHeading !== null) {
        spot.vx = Math.cos(spot.wakeHeading);
        spot.vy = Math.sin(spot.wakeHeading);
        spot.wakeHeading = null;
      }
      applyFloat(dt, feel);
    } else {
      applyFloat(dt, feel);
    }

    const speed = Math.hypot(spot.vx, spot.vy);
    if (speed > feel.maxSpeed) {
      spot.vx *= feel.maxSpeed / speed;
      spot.vy *= feel.maxSpeed / speed;
    }
    spot.x += spot.vx * dt;
    spot.y += spot.vy * dt;
    collideWalls();
  }

  function draw() {
    const isIdleOpen = spot.mode === "open" && !anims.r;
    const passThrough = isIdleOpen || contextPass ? "none" : "auto";
    if (canvas.style.pointerEvents !== passThrough) canvas.style.pointerEvents = passThrough;

    if (isIdleOpen) {
      if (drawnOverlay) {
        ctx.clearRect(0, 0, width, height);
        drawnOverlay = false;
      }
      return;
    }

    drawnOverlay = true;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = OVERLAY_COLOR;
    ctx.fillRect(0, 0, width, height);

    const r = spot.r * Math.max(spot.scale, 0);
    if (r > 0) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
    }
  }

  function tick({ delta }: { delta: number }) {
    const isIdleOpen = spot.mode === "open" && !anims.r;
    if (!isIdleOpen) {
      const dt = Math.min(delta / 1000, MAX_FRAME_DT);
      const sub = dt / SUBSTEPS;
      for (let i = 0; i < SUBSTEPS; i++) step(sub);
    }
    draw();
    if (mouse && !contextPass && canvas.style.pointerEvents === "auto") updateCursor(mouse);
  }

  frame.update(tick, true);

  return {
    light(): Light {
      return {
        x: spot.x,
        y: spot.y,
        radius: spot.r * Math.max(spot.scale, 0),
        speed: Math.hypot(spot.vx, spot.vy),
        open: spot.mode === "open",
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
