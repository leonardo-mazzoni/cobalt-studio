import { useEffect, useRef, useState } from "react";
import { Eraser, RotateCcw, Trash2 } from "lucide-react";

interface MaskPainterCanvasProps {
  imageDataUrl: string;
  imageWidth: number;
  imageHeight: number;
  brushSize: number;
  onBrushSizeChange: (size: number) => void;
  onMaskChange: (maskPngBase64: string | null) => void;
}

interface Stroke {
  points: { x: number; y: number }[];
  size: number;
}

export function MaskPainterCanvas({
  imageDataUrl,
  imageWidth,
  imageHeight,
  brushSize,
  onBrushSizeChange,
  onMaskChange,
}: MaskPainterCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);

  // Limpa máscara ao trocar de imagem
  useEffect(() => {
    setStrokes([]);
    onMaskChange(null);
  }, [imageDataUrl, onMaskChange]);

  const redrawAndEmit = (nextStrokes: Stroke[], emit: boolean) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(6, 182, 212, 0.72)";
    ctx.fillStyle = "rgba(6, 182, 212, 0.72)";

    for (const stroke of nextStrokes) {
      if (stroke.points.length === 0) continue;
      ctx.lineWidth = stroke.size;
      if (stroke.points.length === 1) {
        ctx.beginPath();
        ctx.arc(
          stroke.points[0].x,
          stroke.points[0].y,
          stroke.size / 2,
          0,
          Math.PI * 2
        );
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
        for (let i = 1; i < stroke.points.length; i++) {
          ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
        }
        ctx.stroke();
      }
    }

    if (emit) {
      onMaskChange(nextStrokes.length > 0 ? canvas.toDataURL("image/png") : null);
    }
  };

  useEffect(() => {
    redrawAndEmit(strokes, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    const scaleFactor = Math.max(imageWidth, imageHeight) / 600;
    const scaledBrush = Math.max(6, Math.round(brushSize * scaleFactor));
    activeStrokeRef.current = { points: [pt], size: scaledBrush };
    redrawAndEmit([...strokes, activeStrokeRef.current], false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeStrokeRef.current) return;
    const pt = getCanvasPoint(e);
    activeStrokeRef.current.points.push(pt);
    redrawAndEmit([...strokes, activeStrokeRef.current], false);
  };

  const handlePointerUp = () => {
    if (!activeStrokeRef.current) return;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    setStrokes((prev) => [...prev, finished]);
  };

  const handleUndo = () => setStrokes((prev) => prev.slice(0, -1));
  const handleClear = () => setStrokes([]);

  // Limita resolução interna do canvas de máscara a 1024px mantendo proporção exata
  const maxDim = Math.max(imageWidth, imageHeight, 1);
  const ratio = maxDim > 1024 ? 1024 / maxDim : 1;
  const cw = Math.max(64, Math.round(imageWidth * ratio));
  const ch = Math.max(64, Math.round(imageHeight * ratio));

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232B3E] px-4 py-2">
        <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
          <Eraser className="h-3.5 w-3.5 text-[#06B6D4]" />
          <span>Pincel</span>
          <input
            type="range"
            min={10}
            max={110}
            value={brushSize}
            onChange={(e) => onBrushSizeChange(Number(e.target.value))}
            className="w-24"
          />
          <span className="font-mono-tech text-[11px] text-[#60A5FA]">
            {brushSize}px
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={handleUndo}
            disabled={strokes.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#2563EB] disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Desfazer</span>
          </button>
          <button
            onClick={handleClear}
            disabled={strokes.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#EF4444]/50 hover:text-[#FCA5A5] disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
            <span>Limpar</span>
          </button>
        </div>
      </div>

      {/* Área de pintura */}
      <div className="checkerboard-dark relative flex flex-1 items-center justify-center overflow-hidden p-3">
        <div
          className="relative max-h-full max-w-full overflow-hidden rounded-lg border border-[#2563EB]/35 shadow-xl"
          style={{ aspectRatio: `${imageWidth} / ${imageHeight}` }}
        >
          <img
            src={imageDataUrl}
            alt="Pintar máscara"
            draggable={false}
            className="block h-full w-full select-none object-contain"
          />
          <canvas
            ref={canvasRef}
            width={cw}
            height={ch}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
          />
        </div>
      </div>
    </div>
  );
}
