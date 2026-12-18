"use client";

import { useEffect, useRef, useState } from "react";

interface TrailPoint {
  x: number;
  y: number;
  w: number;
  born: number;
  breakBefore?: boolean;
}

/**
 * Computes a continuous, closed, italic calligraphic flourish curve in [0..1] space.
 * Smoothly evolves its harmonic shape over time so it loops forever without ever restarting.
 */
function autonomousTarget(phase: number, slow: number, size: number): { x: number; y: number } {
  // Base calligraphic infinity/cursive ribbon (skewed like italic handwriting)
  const a = phase;
  const morph = Math.sin(slow) * 0.14;

  // Horizontal sweep across the signature baseline
  const rawX =
    Math.sin(a) * 0.34 +
    Math.sin(2 * a + slow * 0.6) * 0.095 +
    Math.cos(3 * a - slow * 0.4) * 0.04;

  // Vertical cursive peaks & lower sweeping underline loops
  const rawY =
    Math.sin(2 * a) * 0.135 +
    Math.cos(3 * a + slow * 0.8) * (0.068 + morph * 0.25) -
    Math.sin(a) * 0.055;

  // Subtle italic slant (-13 deg)
  const slant = -0.22;
  const sx = rawX - rawY * slant;
  const sy = rawY;

  return {
    x: size * (0.5 + sx),
    y: size * (0.48 + sy),
  };
}

export function InkSignatureMark() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hint, setHint] = useState<"idle" | "hover" | "drawing" | "signed">("idle");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const CSS_SIZE = 276;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = CSS_SIZE * dpr;
    canvas.height = CSS_SIZE * dpr;
    ctx.scale(dpr, dpr);

    // Perpetual autonomous ink ribbon
    const ribbon: TrailPoint[] = [];
    // User-drawn personal signature strokes (supports multi-stroke signing!)
    const userStrokes: TrailPoint[][] = [];
    let activeUserStroke: TrailPoint[] | null = null;
    let userReleaseAt = 0;

    // Continuous spring-damped nib state
    let phase = 0;
    let slow = 0;
    const initPt = autonomousTarget(0, 0, CSS_SIZE);
    let nibX = initPt.x;
    let nibY = initPt.y;
    let vx = 0;
    let vy = 0;
    let prevDrawX = initPt.x;
    let prevDrawY = initPt.y;
    let nibTilt = -0.62;

    const pointer = {
      x: initPt.x,
      y: initPt.y,
      inside: false,
      down: false,
    };

    const getLocalPos = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width) * CSS_SIZE,
        y: ((e.clientY - rect.top) / rect.height) * CSS_SIZE,
      };
    };

    const handlePointerEnter = (e: PointerEvent) => {
      const p = getLocalPos(e);
      pointer.x = p.x;
      pointer.y = p.y;
      pointer.inside = true;
      if (!pointer.down && userStrokes.length === 0) setHint("hover");
    };

    const handlePointerMove = (e: PointerEvent) => {
      const p = getLocalPos(e);
      pointer.x = p.x;
      pointer.y = p.y;
      pointer.inside = true;

      if (pointer.down && activeUserStroke) {
        const last = activeUserStroke[activeUserStroke.length - 1];
        const dx = p.x - last.x;
        const dy = p.y - last.y;
        const dist = Math.hypot(dx, dy);
        if (dist >= 1.8) {
          const downFactor = Math.max(0, dy / (dist || 1));
          const speedFactor = Math.max(0.25, 1 - dist / 26);
          const w = 1.5 + downFactor * 2.5 + speedFactor * 1.1;
          activeUserStroke.push({ x: p.x, y: p.y, w, born: performance.now() });
          nibX = p.x;
          nibY = p.y;
        }
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      const p = getLocalPos(e);
      pointer.x = p.x;
      pointer.y = p.y;
      pointer.down = true;
      pointer.inside = true;
      userReleaseAt = 0;
      nibX = p.x;
      nibY = p.y;
      vx = 0;
      vy = 0;

      // Start a new user ink stroke (multi-stroke allowed if within hold window)
      const stroke: TrailPoint[] = [{ x: p.x, y: p.y, w: 2.4, born: performance.now() }];
      activeUserStroke = stroke;
      userStrokes.push(stroke);
      setHint("drawing");
    };

    const handlePointerUp = () => {
      if (!pointer.down) return;
      pointer.down = false;
      activeUserStroke = null;
      userReleaseAt = performance.now();
      prevDrawX = nibX;
      prevDrawY = nibY;
      setHint("signed");
    };

    const handlePointerLeave = () => {
      pointer.inside = false;
      if (!pointer.down && userStrokes.length === 0) setHint("idle");
    };

    canvas.addEventListener("pointerenter", handlePointerEnter);
    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerdown", handlePointerDown);
    canvas.addEventListener("pointerup", handlePointerUp);
    canvas.addEventListener("pointercancel", handlePointerUp);
    canvas.addEventListener("pointerleave", handlePointerLeave);

    const drawBaseline = () => {
      const y = CSS_SIZE * 0.77;
      const x1 = CSS_SIZE * 0.11;
      const x2 = CSS_SIZE * 0.89;

      ctx.save();
      ctx.strokeStyle = pointer.down
        ? "rgba(15, 23, 42, 0.34)"
        : "rgba(15, 23, 42, 0.16)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.stroke();

      // Quiet monochrome "×" sign-here mark
      const cx = x1 + 4;
      const cy = y - 10;
      const s = 3.5;
      ctx.strokeStyle = pointer.down
        ? "rgba(15, 23, 42, 0.52)"
        : "rgba(15, 23, 42, 0.28)";
      ctx.lineWidth = 1.25;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(cx - s, cy - s);
      ctx.lineTo(cx + s, cy + s);
      ctx.moveTo(cx + s, cy - s);
      ctx.lineTo(cx - s, cy + s);
      ctx.stroke();
      ctx.restore();
    };

    const drawNib = (x: number, y: number, angle: number, alpha: number, pressed: boolean) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      const scale = pressed ? 1.06 : 1;
      ctx.scale(scale, scale);

      // Refined geometric fountain-pen nib silhouette
      ctx.fillStyle = `rgba(15, 23, 42, ${alpha})`;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(9.5, -4.4);
      ctx.lineTo(14.5, -1.6);
      ctx.lineTo(14.5, 1.6);
      ctx.lineTo(9.5, 4.4);
      ctx.closePath();
      ctx.fill();

      // Fine ink slit + breather hole
      ctx.strokeStyle = "#f5f5f3";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(1.2, 0);
      ctx.lineTo(7.5, 0);
      ctx.stroke();

      ctx.fillStyle = "#f5f5f3";
      ctx.beginPath();
      ctx.arc(8.2, 0, 1.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    // Static fallback for prefers-reduced-motion
    if (reducedMotion) {
      ctx.clearRect(0, 0, CSS_SIZE, CSS_SIZE);
      drawBaseline();
      const staticPts: TrailPoint[] = [];
      for (let i = 0; i <= 140; i++) {
        const p = (i / 140) * Math.PI * 2;
        const pt = autonomousTarget(p, 0.3, CSS_SIZE);
        staticPts.push({ x: pt.x, y: pt.y, w: 2.3, born: 0 });
      }
      ctx.strokeStyle = "rgba(15, 23, 42, 0.9)";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (let i = 1; i < staticPts.length; i++) {
        const a = staticPts[i - 1];
        const b = staticPts[i];
        const dy = b.y - a.y;
        const dist = Math.hypot(b.x - a.x, dy) || 1;
        ctx.lineWidth = 1.4 + Math.max(0, dy / dist) * 2.4;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      const end = staticPts[staticPts.length - 1];
      drawNib(end.x, end.y, -0.62, 0.95, false);
      return;
    }

    // Pre-seed ribbon slightly so it starts mid-flow on initial load (no cold start)
    const nowInit = performance.now();
    for (let i = 75; i >= 0; i--) {
      const p = -i * 0.045;
      const pt = autonomousTarget(p, 0, CSS_SIZE);
      ribbon.push({
        x: pt.x,
        y: pt.y,
        w: 2.2,
        born: nowInit - i * 28,
      });
    }

    let lastTime = performance.now();
    let rafId = 0;
    const RIBBON_LIFE_MS = 2700;
    const USER_HOLD_MS = 2300;
    const USER_FADE_MS = 1100;

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      // Advance continuous phase smoothly
      phase += dt * 1.42;
      slow += dt * 0.23;

      const userHasInk = userStrokes.length > 0;
      const sinceRelease = userReleaseAt > 0 ? now - userReleaseAt : 0;
      const userStillHolding = pointer.down || (userHasInk && sinceRelease < USER_HOLD_MS);
      const userAlpha =
        !userHasInk
          ? 0
          : pointer.down || sinceRelease < USER_HOLD_MS
            ? 1
            : Math.max(0, 1 - (sinceRelease - USER_HOLD_MS) / USER_FADE_MS);

      // Clear user strokes smoothly once faded out
      if (userHasInk && !pointer.down && sinceRelease >= USER_HOLD_MS + USER_FADE_MS) {
        userStrokes.length = 0;
        userReleaseAt = 0;
        setHint(pointer.inside ? "hover" : "idle");
      }

      // Compute nib physics when not actively pressing down
      if (!pointer.down) {
        const auto = autonomousTarget(phase, slow, CSS_SIZE);
        let targetX = auto.x;
        let targetY = auto.y;

        if (pointer.inside && !userStillHolding) {
          // Responsive magnetic follow blended softly with subtle organic sway
          targetX = pointer.x + Math.cos(phase * 1.3) * 4;
          targetY = pointer.y + Math.sin(phase * 1.3) * 4;
        } else if (userStillHolding) {
          // Rest gently slightly lifted from the end of the user's signature
          targetX = nibX;
          targetY = nibY;
        }

        const stiffness = pointer.inside ? 34 : 18;
        const damping = pointer.inside ? 9.5 : 7.2;
        const ax = (targetX - nibX) * stiffness - vx * damping;
        const ay = (targetY - nibY) * stiffness - vy * damping;
        vx += ax * dt;
        vy += ay * dt;
        nibX += vx * dt;
        nibY += vy * dt;

        // Emit continuous ribbon trail points whenever nib glides (except during user hold)
        if (!userStillHolding) {
          const dx = nibX - prevDrawX;
          const dy = nibY - prevDrawY;
          const dist = Math.hypot(dx, dy);
          if (dist >= 1.6) {
            const downFactor = Math.max(0, dy / dist);
            const speedClamp = Math.min(1, dist / 14);
            const w = 1.45 + downFactor * 2.95 + (1 - speedClamp) * 0.7;
            ribbon.push({
              x: nibX,
              y: nibY,
              w,
              born: now,
              breakBefore: dist > 42,
            });
            prevDrawX = nibX;
            prevDrawY = nibY;
          }
        }
      }

      // Smooth nib tilt aligned subtly with movement
      const targetTilt = pointer.down
        ? -0.52
        : -0.62 + Math.max(-0.24, Math.min(0.24, vx * 0.0014));
      nibTilt += (targetTilt - nibTilt) * Math.min(1, dt * 10);

      // Prune expired ribbon points
      while (ribbon.length > 0 && now - ribbon[0].born > RIBBON_LIFE_MS) {
        ribbon.shift();
      }

      // Render canvas
      ctx.clearRect(0, 0, CSS_SIZE, CSS_SIZE);
      drawBaseline();

      // 1. Draw perpetual flowing ink ribbon (fades softly when user is actively signing)
      const ribbonGlobalFade = userHasInk ? Math.max(0.08, 1 - userAlpha * 0.92) : 1;
      if (ribbon.length > 1) {
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (let i = 1; i < ribbon.length; i++) {
          const a = ribbon[i - 1];
          const b = ribbon[i];
          if (b.breakBefore) continue;

          const age = (now - b.born) / RIBBON_LIFE_MS; // 0 (newest) -> 1 (oldest)
          if (age >= 1) continue;

          // Smooth S-curve taper so the tail dissolves seamlessly into nothing
          const life = 1 - age;
          const alpha = Math.pow(life, 1.35) * 0.95 * ribbonGlobalFade;
          const width = b.w * (0.28 + 0.72 * Math.pow(life, 0.55));

          ctx.strokeStyle = `rgba(15, 23, 42, ${alpha})`;
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 2. Draw user's own interactive fountain-pen strokes
      if (userStrokes.length > 0 && userAlpha > 0.01) {
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = `rgba(15, 23, 42, ${0.98 * userAlpha})`;
        for (const stroke of userStrokes) {
          if (stroke.length === 1) {
            ctx.fillStyle = `rgba(15, 23, 42, ${0.98 * userAlpha})`;
            ctx.beginPath();
            ctx.arc(stroke[0].x, stroke[0].y, 1.4, 0, Math.PI * 2);
            ctx.fill();
            continue;
          }
          for (let i = 1; i < stroke.length; i++) {
            const a = stroke[i - 1];
            const b = stroke[i];
            ctx.lineWidth = (a.w + b.w) * 0.5;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 3. Draw the fountain-pen nib
      const liftOffset = !pointer.down && userStillHolding ? 5 : 0;
      const nibAlpha = !pointer.down && userStillHolding ? 0.45 : 0.96;
      drawNib(nibX + liftOffset, nibY - liftOffset, nibTilt, nibAlpha, pointer.down);

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      canvas.removeEventListener("pointerenter", handlePointerEnter);
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerdown", handlePointerDown);
      canvas.removeEventListener("pointerup", handlePointerUp);
      canvas.removeEventListener("pointercancel", handlePointerUp);
      canvas.removeEventListener("pointerleave", handlePointerLeave);
    };
  }, []);

  return (
    <div className="group relative flex flex-col items-center justify-center select-none">
      <canvas
        ref={canvasRef}
        aria-label="Interactive fountain-pen signature canvas — hover to guide the nib or click and drag to sign"
        className="h-[232px] w-[232px] touch-none cursor-crosshair sm:h-[276px] sm:w-[276px]"
      />
      <span
        className={`pointer-events-none -mt-6 font-mono text-[10px] tracking-wider uppercase transition-opacity duration-300 ${
          hint === "drawing"
            ? "text-slate-600 opacity-100"
            : hint === "signed"
              ? "text-slate-900 opacity-100"
              : hint === "hover"
                ? "text-slate-500 opacity-100"
                : "text-slate-400 opacity-0 group-hover:opacity-100"
        }`}
      >
        {hint === "drawing"
          ? "Signing..."
          : hint === "signed"
            ? "Signed"
            : "Drag to sign"}
      </span>
    </div>
  );
}
