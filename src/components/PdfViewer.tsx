"use client";

import { useEffect, useRef, useState } from "react";
import type { FieldRecord } from "@/lib/types";
import { Check, Loader2, PenLine } from "lucide-react";

interface PdfViewerProps {
  pdfUrl: string;
  zoom: number;
  fields?: FieldRecord[];
  fieldValues?: Record<string, string>;
  signaturePreviewUrl?: string | null;
  interactive?: boolean;
  activeFieldId?: string | null;
  onFieldChange?: (fieldId: string, value: string) => void;
  onSelectSignatureField?: (fieldId: string) => void;
  onPagesLoaded?: (count: number) => void;
}

interface RenderedPage {
  pageNumber: number;
  width: number;
  height: number;
}

export function PdfViewer({
  pdfUrl,
  zoom,
  fields = [],
  fieldValues = {},
  signaturePreviewUrl,
  interactive = false,
  activeFieldId,
  onFieldChange,
  onSelectSignatureField,
  onPagesLoaded,
}: PdfViewerProps) {
  const [pages, setPages] = useState<RenderedPage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pdfDocRef = useRef<unknown>(null);
  const canvasRefs = useRef<Record<number, HTMLCanvasElement | null>>({});
  const onPagesLoadedRef = useRef(onPagesLoaded);
  onPagesLoadedRef.current = onPagesLoaded;

  // Load PDF document via pdfjs-dist
  useEffect(() => {
    let cancelled = false;
    let activeTask: { destroy: () => Promise<void> } | null = null;
    setLoading(true);
    setError(null);

    async function load() {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

        const loadingTask = pdfjs.getDocument({
          url: pdfUrl,
          withCredentials: false,
        });
        activeTask = loadingTask;
        const pdf = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy().catch(() => {});
          return;
        }

        pdfDocRef.current = pdf;
        const pageList: RenderedPage[] = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const p = await pdf.getPage(i);
          const vp = p.getViewport({ scale: 1 });
          pageList.push({ pageNumber: i, width: vp.width, height: vp.height });
        }
        if (cancelled) {
          void loadingTask.destroy().catch(() => {});
          return;
        }
        setPages(pageList);
        onPagesLoadedRef.current?.(pdf.numPages);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Unable to load PDF document.");
        setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
      pdfDocRef.current = null;
      if (activeTask) {
        void activeTask.destroy().catch(() => {});
      }
    };
  }, [pdfUrl]);

  // Render pages onto canvases whenever pages or zoom change
  useEffect(() => {
    if (!pdfDocRef.current || pages.length === 0) return;
    let cancelled = false;
    const renderTasks: Array<{ cancel: () => void }> = [];

    async function renderAll() {
      const pdf = pdfDocRef.current as {
        getPage: (n: number) => Promise<{
          getViewport: (opts: { scale: number }) => { width: number; height: number };
          render: (opts: {
            canvasContext: CanvasRenderingContext2D;
            viewport: { width: number; height: number };
            canvas: HTMLCanvasElement;
          }) => { promise: Promise<void>; cancel: () => void };
        }>;
      };
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      for (const pg of pages) {
        if (cancelled) return;
        const canvas = canvasRefs.current[pg.pageNumber];
        if (!canvas) continue;
        const page = await pdf.getPage(pg.pageNumber);
        const viewport = page.getViewport({ scale: zoom * dpr });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;

        const task = page.render({ canvasContext: ctx, viewport, canvas });
        renderTasks.push(task);
        try {
          await task.promise;
        } catch {
          // Ignore cancelled renders on zoom change
        }
      }
    }

    renderAll();
    return () => {
      cancelled = true;
      renderTasks.forEach((t) => {
        try {
          t.cancel();
        } catch {
          // ignore
        }
      });
    };
  }, [pages, zoom]);

  if (loading) {
    return (
      <div className="flex min-h-[460px] flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white p-12 text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin text-slate-700" />
        <p className="text-sm font-medium">Rendering document pages...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-700">
        <p className="font-medium">Could not render PDF preview</p>
        <p className="mt-1 text-xs text-red-600">{error}</p>
        <a
          href={pdfUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-block rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white"
        >
          Open PDF Directly
        </a>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-6">
      {pages.map((pg) => {
        const displayW = Math.round(pg.width * zoom);
        const displayH = Math.round(pg.height * zoom);
        const pageFields = fields.filter((f) => f.page === pg.pageNumber);

        return (
          <div
            key={pg.pageNumber}
            className="relative max-w-full overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-sm"
            style={{
              width: `${displayW}px`,
              aspectRatio: `${pg.width} / ${pg.height}`,
            }}
          >
            <canvas
              ref={(el) => {
                canvasRefs.current[pg.pageNumber] = el;
              }}
              className="block h-full w-full"
            />

            {/* Page number tag */}
            <div className="pointer-events-none absolute top-2.5 right-2.5 rounded-md bg-slate-900/70 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs">
              Page {pg.pageNumber} / {pages.length}
            </div>

            {/* Interactive Placed Fields Overlay */}
            {interactive &&
              pageFields.map((field) => {
                const val = fieldValues[field.id] ?? field.value ?? "";
                const isActive = activeFieldId === field.id;
                const isFilled =
                  field.type === "signature"
                    ? Boolean(signaturePreviewUrl)
                    : field.type === "checkbox"
                      ? val === "true"
                      : Boolean(val.trim());

                return (
                  <div
                    key={field.id}
                    id={`field-${field.id}`}
                    style={{
                      left: `${field.x * 100}%`,
                      top: `${field.y * 100}%`,
                      width: `${field.width * 100}%`,
                      height: `${field.height * 100}%`,
                    }}
                    className={`absolute flex items-center justify-center rounded-md border-2 transition ${
                      isActive
                        ? "border-blue-600 bg-blue-50/90 ring-4 ring-blue-500/20"
                        : isFilled
                          ? "border-emerald-500/80 bg-emerald-50/40"
                          : "border-amber-500 bg-amber-50/85 hover:bg-amber-100/85"
                    }`}
                  >
                    {field.type === "signature" ? (
                      <button
                        type="button"
                        onClick={() => onSelectSignatureField?.(field.id)}
                        className="flex h-full w-full items-center justify-center p-1 text-xs font-semibold text-slate-800"
                      >
                        {signaturePreviewUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={signaturePreviewUrl}
                            alt="Adopted signature"
                            className="max-h-full max-w-full object-contain"
                          />
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-amber-900">
                            <PenLine className="h-3.5 w-3.5" />
                            {field.label || "Sign Here"}
                          </span>
                        )}
                      </button>
                    ) : field.type === "checkbox" ? (
                      <button
                        type="button"
                        onClick={() => onFieldChange?.(field.id, val === "true" ? "false" : "true")}
                        className="flex h-full w-full items-center justify-center"
                        title={field.label || "Checkbox"}
                      >
                        {val === "true" ? (
                          <Check className="h-4 w-4 text-emerald-700" strokeWidth={3} />
                        ) : (
                          <span className="h-3.5 w-3.5 rounded-xs border border-slate-500 bg-white" />
                        )}
                      </button>
                    ) : (
                      <input
                        type="text"
                        value={val}
                        onChange={(e) => onFieldChange?.(field.id, e.target.value)}
                        placeholder={
                          field.label ||
                          (field.type === "initials"
                            ? "Initials"
                            : field.type === "date"
                              ? "Date"
                              : "Enter text")
                        }
                        className="h-full w-full bg-transparent px-1.5 text-xs font-medium text-slate-900 outline-none placeholder:text-amber-800/70"
                      />
                    )}
                  </div>
                );
              })}
          </div>
        );
      })}
    </div>
  );
}
