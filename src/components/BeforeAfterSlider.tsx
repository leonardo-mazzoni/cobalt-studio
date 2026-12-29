import { useRef, useState } from "react";
import { MoveHorizontal } from "lucide-react";

interface BeforeAfterSliderProps {
  beforeUrl: string;
  afterUrl: string;
  inspectBg: "checker" | "white" | "black" | "cobalt";
  beforeLabel?: string;
  afterLabel?: string;
}

export function BeforeAfterSlider({
  beforeUrl,
  afterUrl,
  inspectBg,
  beforeLabel = "Original",
  afterLabel = "IA Local",
}: BeforeAfterSliderProps) {
  const [splitPct, setSplitPct] = useState(50);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(2, Math.min(98, pct)));
  };

  const bgClass =
    inspectBg === "checker"
      ? "checkerboard-dark"
      : inspectBg === "white"
      ? "bg-white"
      : inspectBg === "black"
      ? "bg-black"
      : "bg-[#2563EB]";

  return (
    <div
      ref={containerRef}
      onPointerDown={(e) => {
        draggingRef.current = true;
        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
        updateFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (draggingRef.current) updateFromClientX(e.clientX);
      }}
      onPointerUp={() => {
        draggingRef.current = false;
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      className={`relative h-full w-full select-none overflow-hidden rounded-xl border border-[#232B3E] ${bgClass}`}
    >
      {/* Imagem Depois (fundo completo) */}
      <img
        src={afterUrl}
        alt="Resultado IA"
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full object-contain p-3"
      />

      {/* Imagem Antes (recortada pelo clip-path) */}
      <div
        className="pointer-events-none absolute inset-0 bg-[#090B10]/90"
        style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
      >
        <img
          src={beforeUrl}
          alt="Original"
          draggable={false}
          className="h-full w-full object-contain p-3"
        />
      </div>

      {/* Linha divisória e handle */}
      <div
        className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-[#3B82F6] shadow-[0_0_12px_rgba(59,130,246,0.9)]"
        style={{ left: `${splitPct}%` }}
      >
        <div className="absolute left-1/2 top-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-[#60A5FA] bg-[#090B10] text-[#60A5FA] shadow-lg">
          <MoveHorizontal className="h-4 w-4" />
        </div>
      </div>

      {/* Labels */}
      <span className="pointer-events-none absolute left-3 top-3 rounded-md border border-[#232B3E] bg-[#090B10]/85 px-2 py-0.5 text-[10px] font-medium text-[#CBD5E1]">
        {beforeLabel}
      </span>
      <span className="pointer-events-none absolute right-3 top-3 rounded-md border border-[#06B6D4]/40 bg-[#090B10]/85 px-2 py-0.5 text-[10px] font-medium text-[#06B6D4]">
        {afterLabel}
      </span>
    </div>
  );
}
