"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, PenTool, Type } from "lucide-react";

export interface SignatureOutput {
  signature_type: "draw" | "type";
  signature_typed_text?: string;
  signature_font?: string;
  signature_png_base64: string;
}

const FONT_OPTIONS = [
  { id: "dancing", label: "Classic Script", cssVar: "--font-sig-dancing", className: "sig-font-dancing" },
  { id: "caveat", label: "Natural Pen", cssVar: "--font-sig-caveat", className: "sig-font-caveat" },
  { id: "vibes", label: "Formal Ink", cssVar: "--font-sig-vibes", className: "sig-font-vibes" },
] as const;

const INK_COLORS = [
  { id: "navy", label: "Ink Navy", hex: "#142c54" },
  { id: "black", label: "Classic Black", hex: "#111827" },
] as const;

interface SignaturePadProps {
  defaultName: string;
  onChange: (sig: SignatureOutput | null) => void;
}

export function SignaturePad({ defaultName, onChange }: SignaturePadProps) {
  const [mode, setMode] = useState<"type" | "draw">("type");
  const [typedText, setTypedText] = useState(defaultName);
  const [isSyncedToName, setIsSyncedToName] = useState(true);
  const [fontId, setFontId] = useState<(typeof FONT_OPTIONS)[number]["id"]>("dancing");
  const [inkHex, setInkHex] = useState<string>(INK_COLORS[0].hex);

  // Keep typed signature synced to Full Name until the signer manually edits it
  useEffect(() => {
    if (isSyncedToName) {
      setTypedText(defaultName);
    }
  }, [defaultName, isSyncedToName]);

  // Drawing canvas state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const [hasStrokes, setHasStrokes] = useState(false);

  // Render typed signature cleanly to an offscreen high-DPI PNG canvas
  const renderTypedPng = useCallback(
    (text: string, selectedFontId: string, colorHex: string): string | null => {
      const trimmed = text.trim();
      if (!trimmed || typeof document === "undefined") return null;

      const canvas = document.createElement("canvas");
      const width = 960;
      const height = 260;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;

      ctx.clearRect(0, 0, width, height);

      const fontMeta = FONT_OPTIONS.find((f) => f.id === selectedFontId) || FONT_OPTIONS[0];
      const computedFamily =
        getComputedStyle(document.documentElement).getPropertyValue(fontMeta.cssVar).trim() ||
        "cursive";

      let fontSize = selectedFontId === "vibes" ? 118 : 108;
      ctx.fillStyle = colorHex;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // Shrink font size if name is long so it never clips
      while (fontSize > 42) {
        ctx.font = `600 ${fontSize}px ${computedFamily}, cursive`;
        if (ctx.measureText(trimmed).width <= width - 72) break;
        fontSize -= 6;
      }

      ctx.fillText(trimmed, width / 2, height / 2 + 4);
      return canvas.toDataURL("image/png");
    },
    []
  );

  // Sync typed signature to parent whenever text/font/ink/mode changes
  useEffect(() => {
    if (mode !== "type") return;
    let cancelled = false;

    const emit = () => {
      if (cancelled) return;
      const png = renderTypedPng(typedText, fontId, inkHex);
      if (!png) {
        onChange(null);
      } else {
        onChange({
          signature_type: "type",
          signature_typed_text: typedText.trim(),
          signature_font: fontId,
          signature_png_base64: png,
        });
      }
    };

    if (typeof document !== "undefined" && document.fonts?.ready) {
      document.fonts.ready.then(emit);
    } else {
      emit();
    }
    return () => {
      cancelled = true;
    };
  }, [mode, typedText, fontId, inkHex, onChange, renderTypedPng]);

  // Setup high-DPI drawing canvas when entering draw mode
  const initDrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.scale(dpr, dpr);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
    }
  }, []);

  useEffect(() => {
    if (mode === "draw") {
      setHasStrokes(false);
      // Wait a frame so layout dimensions exist when switching into draw mode
      const id = requestAnimationFrame(() => {
        initDrawCanvas();
        onChange(null);
      });
      return () => cancelAnimationFrame(id);
    }
  }, [mode, initDrawCanvas, onChange]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const pt = getPoint(e);
    lastPointRef.current = pt;

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = inkHex;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    setHasStrokes(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !lastPointRef.current) return;

    const pt = getPoint(e);
    ctx.strokeStyle = inkHex;
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPointRef.current = pt;
  };

  const emitDrawnCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const png = canvas.toDataURL("image/png");
    onChange({
      signature_type: "draw",
      signature_png_base64: png,
    });
  };

  const handlePointerUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastPointRef.current = null;
    emitDrawnCanvas();
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasStrokes(false);
    onChange(null);
  };

  const selectedFont = FONT_OPTIONS.find((f) => f.id === fontId) || FONT_OPTIONS[0];
  const nameMismatch =
    mode === "type" &&
    Boolean(defaultName.trim()) &&
    Boolean(typedText.trim()) &&
    typedText.trim().toLowerCase() !== defaultName.trim().toLowerCase();

  return (
    <div className="space-y-3">
      {/* Mode + Ink Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5">
          <button
            type="button"
            onClick={() => setMode("type")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              mode === "type"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Type className="h-3.5 w-3.5" />
            Type
          </button>
          <button
            type="button"
            onClick={() => setMode("draw")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              mode === "draw"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <PenTool className="h-3.5 w-3.5" />
            Draw
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-slate-500">Ink</span>
          {INK_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              title={c.label}
              onClick={() => setInkHex(c.hex)}
              className={`h-5 w-5 rounded-full border-2 transition ${
                inkHex === c.hex ? "scale-110 border-slate-900 ring-2 ring-slate-300" : "border-white"
              }`}
              style={{ backgroundColor: c.hex }}
            />
          ))}
        </div>
      </div>

      {mode === "type" ? (
        <div className="space-y-2.5">
          <input
            type="text"
            value={typedText}
            onChange={(e) => {
              const next = e.target.value;
              setTypedText(next);
              setIsSyncedToName(
                next.trim() === "" || next.trim().toLowerCase() === defaultName.trim().toLowerCase()
              );
            }}
            placeholder="Type your full signature"
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
          />

          {nameMismatch && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              <span>
                Typed signature doesn&apos;t match Full Name ({defaultName.trim()}).
              </span>
              <button
                type="button"
                onClick={() => {
                  setTypedText(defaultName);
                  setIsSyncedToName(true);
                }}
                className="shrink-0 font-semibold underline underline-offset-2 hover:text-amber-950"
              >
                Sync to name
              </button>
            </div>
          )}

          {/* Live Signature Preview */}
          <div className="relative flex h-28 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white px-4">
            <div className="pointer-events-none absolute right-5 bottom-5 left-5 border-b border-dashed border-slate-200" />
            <span className="pointer-events-none absolute bottom-1.5 left-5 text-[10px] font-medium tracking-wider text-slate-400 uppercase">
              Signature Preview
            </span>
            {typedText.trim() ? (
              <span
                className={`${selectedFont.className} select-none truncate text-4xl sm:text-5xl`}
                style={{ color: inkHex }}
              >
                {typedText}
              </span>
            ) : (
              <span className="text-xs text-slate-400">Your signature appears here</span>
            )}
          </div>

          {/* Style pills */}
          <div className="grid grid-cols-3 gap-2">
            {FONT_OPTIONS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFontId(f.id)}
                className={`rounded-lg border px-2.5 py-2 text-center transition ${
                  fontId === f.id
                    ? "border-slate-900 bg-slate-900/5 text-slate-900"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                }`}
              >
                <div className={`${f.className} truncate text-xl leading-tight`} style={{ color: inkHex }}>
                  {typedText.trim() || "Signature"}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">{f.label}</div>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="relative h-36 w-full overflow-hidden rounded-xl border border-slate-300 bg-white">
            <div className="pointer-events-none absolute right-5 bottom-7 left-5 border-b border-dashed border-slate-200" />
            {!hasStrokes && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                Draw your signature here with mouse, trackpad, or finger
              </div>
            )}
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="h-full w-full touch-none cursor-crosshair"
            />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-500">
              {hasStrokes ? "Signature captured" : "Sign above the dotted line"}
            </span>
            <button
              type="button"
              onClick={clearCanvas}
              disabled={!hasStrokes}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40"
            >
              <Eraser className="h-3.5 w-3.5" />
              Clear
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
