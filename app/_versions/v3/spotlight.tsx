"use client";

import { useEffect, useRef } from "react";
import { startOverlay } from "./overlay";
import { startWater } from "./water";

export function Spotlight() {
  const water = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const spot = startOverlay(overlay.current!);
    const stopWater = startWater(water.current!, spot.light);
    return () => {
      stopWater();
      spot.destroy();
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
        // Starts open and lets events through; overlay.ts toggles pointer-events when active.
        className="pointer-events-none fixed inset-0 z-40 h-full w-full touch-none select-none"
      />
    </>
  );
}
