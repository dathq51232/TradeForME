"use client";
import { useRef } from "react";

/**
 * A border that can be dragged to resize the panel it sits on. While dragging, `apply(px)` sizes the panel directly
 * (no React render per move); on release `commit(px)` saves the size. A double click calls `reset`.
 * `edge` is the side of the panel the handle is on: "start" (left / top) grows the panel when dragged left / up.
 */
export function DragHandle({ axis, edge, measure, apply, commit, reset, min, max, className = "", title, inside = false }: {
  axis: "x" | "y"; edge: "start" | "end"; /** within the panel's box (for a panel that clips what overflows) */ inside?: boolean;
  measure: () => number; apply: (px: number) => void; commit: (px: number) => void; reset?: () => void;
  min: number; max: number; className?: string; title?: string;
}) {
  const drag = useRef<{ pos: number; size: number; last: number } | null>(null);
  const at = (e: React.PointerEvent) => (axis === "x" ? e.clientX : e.clientY);
  const sizeFor = (e: React.PointerEvent) => {
    const d = drag.current!;
    const delta = (at(e) - d.pos) * (edge === "end" ? 1 : -1);
    return Math.round(Math.min(max, Math.max(min, d.size + delta)));
  };
  const place = axis === "x"
    ? `inset-y-0 w-2 cursor-col-resize ${edge === "start" ? (inside ? "left-0" : "-left-1") : inside ? "right-0" : "-right-1"}`
    : `inset-x-0 h-2 cursor-row-resize ${edge === "start" ? (inside ? "top-0" : "-top-1") : inside ? "bottom-0" : "-bottom-1"}`;
  return (
    <div role="separator" aria-orientation={axis === "x" ? "vertical" : "horizontal"} title={title ?? "Kéo để đổi kích thước · nháy đúp để về mặc định"}
      className={`group absolute z-30 touch-none select-none ${place} ${className}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the pointer is gone already */ }
        const size = measure();
        drag.current = { pos: at(e), size, last: size };
        document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize";
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const px = sizeFor(e);
        if (px !== drag.current.last) { drag.current.last = px; apply(px); }
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        const px = sizeFor(e);
        drag.current = null;
        document.body.style.cursor = "";
        commit(px);
      }}
      onPointerCancel={() => { drag.current = null; document.body.style.cursor = ""; }}
      onDoubleClick={() => reset?.()}>
      <span aria-hidden className={`pointer-events-none absolute bg-accent/0 transition-colors group-hover:bg-accent/60 group-active:bg-accent ${axis === "x" ? "inset-y-0 left-1/2 w-0.5 -translate-x-1/2" : "inset-x-0 top-1/2 h-0.5 -translate-y-1/2"}`} />
    </div>
  );
}
