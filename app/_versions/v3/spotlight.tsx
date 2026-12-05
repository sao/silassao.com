"use client";

import { useEffect, useRef } from "react";
import { startBall } from "./ball";
import { startWater } from "./water";

// The two layers around the page content: the water behind it, and the black
// layer with the ball-shaped hole in front of it (below the version switcher,
// which stays reachable). Render this before <main> so the water paints under
// the content.
export function Spotlight() {
  const water = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const ball = startBall(overlay.current!);
    const stopWater = startWater(water.current!, ball.light);
    return () => {
      stopWater();
      ball.destroy();
    };
  }, []);

  return (
    <>
      <canvas
        ref={water}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full [image-rendering:pixelated]"
      />
      <canvas
        ref={overlay}
        aria-hidden="true"
        // Starts open and lets events through; ball.ts flips this once the ball forms.
        className="pointer-events-none fixed inset-0 z-40 h-full w-full touch-none select-none"
      />
    </>
  );
}
