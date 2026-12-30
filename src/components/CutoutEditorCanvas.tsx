import { useCallback, useEffect, useRef, useState } from "react";
import {
  Columns2,
  Eraser,
  Eye,
  Hand,
  Loader2,
  Maximize2,
  Paintbrush,
  Redo2,
  RotateCcw,
  Sparkles,
  Undo2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { BeforeAfterSlider } from "./BeforeAfterSlider";

export type CutoutTool = "keep" | "erase" | "wand-keep" | "wand-erase" | "pan";
export type InspectBgMode = "checker" | "white" | "black" | "cobalt";

interface CutoutEditorCanvasProps {
  originalDataUrl: string;
  initialMaskDataUrl: string | null;
  inspectBg: InspectBgMode;
  onInspectBgChange: (bg: InspectBgMode) => void;
  onMaskChange: (maskPngBase64: string, isManuallyEdited: boolean) => void;
  isInferring?: boolean;
  providerBadge?: string | null;
  dimensionsLabel?: string | null;
}

const MAX_UNDO_STEPS = 25;

export function CutoutEditorCanvas({
  originalDataUrl,
  initialMaskDataUrl,
  inspectBg,
  onInspectBgChange,
  onMaskChange,
  isInferring = false,
  providerBadge = null,
  dimensionsLabel = null,
}: CutoutEditorCanvasProps) {
  const [tool, setTool] = useState<CutoutTool>("keep");
  const [brushSize, setBrushSize] = useState(34);
  const [brushSoftness, setBrushSoftness] = useState(30); // 0 = duro, 100 = muito suave
  const [wandTolerance, setWandTolerance] = useState(28);
  const [showMaskOverlay, setShowMaskOverlay] = useState(false);
  const [viewMode, setViewMode] = useState<"edit" | "compare">("edit");
  const [compareAfterUrl, setCompareAfterUrl] = useState<string>("");

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isSpaceDown, setIsSpaceDown] = useState(false);
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [lastWandPixels, setLastWandPixels] = useState<number | null>(null);
  const [cursorPos, setCursorPos] = useState<{
    x: number;
    y: number;
    visible: boolean;
  }>({ x: 0, y: 0, visible: false });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const origRgbRef = useRef<Uint8ClampedArray | null>(null);
  const maskAlphaRef = useRef<Uint8ClampedArray | null>(null);
  const initialAiMaskRef = useRef<Uint8ClampedArray | null>(null);

  const undoStackRef = useRef<Uint8ClampedArray[]>([]);
  const redoStackRef = useRef<Uint8ClampedArray[]>([]);

  const drawingRef = useRef(false);
  const panningRef = useRef(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const lastImgPtRef = useRef<{ x: number; y: number } | null>(null);
  const dimsRef = useRef({ w: 0, h: 0 });

  const syncHistoryFlags = useCallback(() => {
    setCanUndo(undoStackRef.current.length > 0);
    setCanRedo(redoStackRef.current.length > 0);
  }, []);

  const renderComposite = useCallback(
    (overlayFlag = showMaskOverlay) => {
      const canvas = displayCanvasRef.current;
      const orig = origRgbRef.current;
      const mask = maskAlphaRef.current;
      const { w, h } = dimsRef.current;
      if (!canvas || !orig || !mask || w === 0 || h === 0) return;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const out = ctx.createImageData(w, h);
      const dst = out.data;
      const total = w * h;

      if (overlayFlag) {
        // Sobreposição vermelho-cobalto translúcida onde a máscara apaga o fundo
        for (let i = 0; i < total; i++) {
          const idx = i * 4;
          const m = mask[i];
          const r = orig[idx];
          const g = orig[idx + 1];
          const b = orig[idx + 2];
          const oa = orig[idx + 3];
          if (m >= 245) {
            dst[idx] = r;
            dst[idx + 1] = g;
            dst[idx + 2] = b;
            dst[idx + 3] = oa;
          } else {
            const removedWeight = 1 - m / 255;
            const tint = 0.58 * removedWeight;
            dst[idx] = Math.round(r * (1 - tint) + 239 * tint);
            dst[idx + 1] = Math.round(g * (1 - tint) + 68 * tint);
            dst[idx + 2] = Math.round(b * (1 - tint) + 68 * tint);
            dst[idx + 3] = Math.max(150, oa);
          }
        }
      } else {
        for (let i = 0; i < total; i++) {
          const idx = i * 4;
          dst[idx] = orig[idx];
          dst[idx + 1] = orig[idx + 1];
          dst[idx + 2] = orig[idx + 2];
          dst[idx + 3] = (orig[idx + 3] * mask[i]) >> 8;
        }
      }

      ctx.putImageData(out, 0, 0);
    },
    [showMaskOverlay]
  );

  const exportMaskDataUrl = useCallback((): string | null => {
    const mask = maskAlphaRef.current;
    const { w, h } = dimsRef.current;
    if (!mask || w === 0 || h === 0) return null;

    const tmp = document.createElement("canvas");
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext("2d");
    if (!ctx) return null;
    const imgData = ctx.createImageData(w, h);
    const d = imgData.data;
    const total = w * h;
    for (let i = 0; i < total; i++) {
      const v = mask[i];
      const idx = i * 4;
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    return tmp.toDataURL("image/png");
  }, []);

  const exportCleanCompositeDataUrl = useCallback((): string => {
    const orig = origRgbRef.current;
    const mask = maskAlphaRef.current;
    const { w, h } = dimsRef.current;
    if (!orig || !mask || w === 0 || h === 0) return originalDataUrl;

    const tmp = document.createElement("canvas");
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext("2d");
    if (!ctx) return originalDataUrl;
    const out = ctx.createImageData(w, h);
    const dst = out.data;
    const total = w * h;
    for (let i = 0; i < total; i++) {
      const idx = i * 4;
      dst[idx] = orig[idx];
      dst[idx + 1] = orig[idx + 1];
      dst[idx + 2] = orig[idx + 2];
      dst[idx + 3] = (orig[idx + 3] * mask[i]) >> 8;
    }
    ctx.putImageData(out, 0, 0);
    return tmp.toDataURL("image/png");
  }, [originalDataUrl]);

  const emitCurrentMask = useCallback(
    (edited: boolean) => {
      const url = exportMaskDataUrl();
      if (url) onMaskChange(url, edited);
    },
    [exportMaskDataUrl, onMaskChange]
  );

  // Carrega imagem original + máscara inicial (da IA ou opaca 255)
  useEffect(() => {
    let cancelled = false;

    const loadImg = (src: string) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
      });

    (async () => {
      try {
        const origImg = await loadImg(originalDataUrl);
        if (cancelled) return;
        const w = origImg.naturalWidth;
        const h = origImg.naturalHeight;
        dimsRef.current = { w, h };
        setCanvasDims({ w, h });

        const off = document.createElement("canvas");
        off.width = w;
        off.height = h;
        const octx = off.getContext("2d");
        if (!octx) return;
        octx.drawImage(origImg, 0, 0, w, h);
        const origData = octx.getImageData(0, 0, w, h).data;
        origRgbRef.current = new Uint8ClampedArray(origData);

        const total = w * h;
        const alphaArr = new Uint8ClampedArray(total);

        if (initialMaskDataUrl) {
          const mImg = await loadImg(initialMaskDataUrl);
          if (cancelled) return;
          const mCanvas = document.createElement("canvas");
          mCanvas.width = w;
          mCanvas.height = h;
          const mctx = mCanvas.getContext("2d");
          if (mctx) {
            mctx.drawImage(mImg, 0, 0, w, h);
            const md = mctx.getImageData(0, 0, w, h).data;
            for (let i = 0; i < total; i++) {
              alphaArr[i] = md[i * 4];
            }
          }
        } else {
          // Sem IA ainda: inicia 100% opaca para edição manual imediata
          alphaArr.fill(255);
        }

        maskAlphaRef.current = alphaArr;
        initialAiMaskRef.current = new Uint8ClampedArray(alphaArr);
        undoStackRef.current = [];
        redoStackRef.current = [];
        syncHistoryFlags();
        setIsDirty(false);
        setLastWandPixels(null);
        setZoom(1);
        setPan({ x: 0, y: 0 });

        const display = displayCanvasRef.current;
        if (display) {
          display.width = w;
          display.height = h;
        }

        renderComposite(showMaskOverlay);
        const initialUrl = exportMaskDataUrl();
        if (initialUrl) onMaskChange(initialUrl, false);
      } catch (err) {
        console.error("Erro ao inicializar CutoutEditorCanvas:", err);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originalDataUrl, initialMaskDataUrl]);

  // Re-renderiza quando muda o toggle de sobreposição da máscara ou volta pro modo editar
  useEffect(() => {
    if (viewMode === "edit") {
      const display = displayCanvasRef.current;
      const { w, h } = dimsRef.current;
      if (display && w > 0 && h > 0) {
        if (display.width !== w || display.height !== h) {
          display.width = w;
          display.height = h;
        }
        renderComposite(showMaskOverlay);
      }
    }
  }, [showMaskOverlay, viewMode, renderComposite]);

  const pushUndoSnapshot = useCallback(() => {
    const mask = maskAlphaRef.current;
    if (!mask) return;
    undoStackRef.current.push(new Uint8ClampedArray(mask));
    if (undoStackRef.current.length > MAX_UNDO_STEPS) {
      undoStackRef.current.shift();
    }
    redoStackRef.current = [];
    syncHistoryFlags();
  }, [syncHistoryFlags]);

  const handleUndo = useCallback(() => {
    const mask = maskAlphaRef.current;
    if (!mask || undoStackRef.current.length === 0) return;
    const prev = undoStackRef.current.pop()!;
    redoStackRef.current.push(new Uint8ClampedArray(mask));
    maskAlphaRef.current = prev;
    syncHistoryFlags();
    renderComposite();
    emitCurrentMask(undoStackRef.current.length > 0);
    setIsDirty(undoStackRef.current.length > 0);
  }, [emitCurrentMask, renderComposite, syncHistoryFlags]);

  const handleRedo = useCallback(() => {
    const mask = maskAlphaRef.current;
    if (!mask || redoStackRef.current.length === 0) return;
    const next = redoStackRef.current.pop()!;
    undoStackRef.current.push(new Uint8ClampedArray(mask));
    maskAlphaRef.current = next;
    syncHistoryFlags();
    renderComposite();
    emitCurrentMask(true);
    setIsDirty(true);
  }, [emitCurrentMask, renderComposite, syncHistoryFlags]);

  const handleResetToAi = useCallback(() => {
    if (!initialAiMaskRef.current) return;
    pushUndoSnapshot();
    maskAlphaRef.current = new Uint8ClampedArray(initialAiMaskRef.current);
    renderComposite();
    emitCurrentMask(false);
    setIsDirty(false);
    setLastWandPixels(null);
  }, [emitCurrentMask, pushUndoSnapshot, renderComposite]);

  // Atalhos de teclado: Ctrl+Z, Ctrl+Y, Espaço para mover (pan), [ e ] para tamanho do pincel
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      } else if (e.code === "Space") {
        e.preventDefault();
        setIsSpaceDown(true);
      } else if (e.key === "[") {
        setBrushSize((s) => Math.max(6, s - 6));
      } else if (e.key === "]") {
        setBrushSize((s) => Math.min(140, s + 6));
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setIsSpaceDown(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [handleRedo, handleUndo]);

  const clientToImageCoords = (clientX: number, clientY: number) => {
    const canvas = displayCanvasRef.current;
    const { w, h } = dimsRef.current;
    if (!canvas || w === 0 || h === 0) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = ((clientX - rect.left) / rect.width) * w;
    const y = ((clientY - rect.top) / rect.height) * h;
    return { x, y, scaleX: w / rect.width };
  };

  // Aplica uma pincelada suave ou dura diretamente no array de máscara (0..255)
  const paintDab = (cx: number, cy: number, radiusImg: number, targetVal: 0 | 255) => {
    const mask = maskAlphaRef.current;
    const { w, h } = dimsRef.current;
    if (!mask) return;

    const r = Math.max(1.5, radiusImg);
    const softnessFrac = Math.min(0.92, Math.max(0.0, brushSoftness / 100));
    const innerR = r * (1 - softnessFrac);

    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(w - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(h - 1, Math.ceil(cy + r));
    const r2 = r * r;

    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const rowOffset = y * w;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;

        const dist = Math.sqrt(d2);
        let strength = 1;
        if (dist > innerR && r > innerR) {
          const t = (dist - innerR) / (r - innerR);
          strength = 1 - t * t * (3 - 2 * t); // smoothstep
        }

        const idx = rowOffset + x;
        const cur = mask[idx];
        if (targetVal === 255) {
          const next = Math.round(cur + (255 - cur) * strength);
          if (next > cur) mask[idx] = next;
        } else {
          const next = Math.round(cur * (1 - strength));
          if (next < cur) mask[idx] = next;
        }
      }
    }
  };

  const paintStrokeSegment = (
    p0: { x: number; y: number },
    p1: { x: number; y: number },
    radiusImg: number,
    targetVal: 0 | 255
  ) => {
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const dist = Math.hypot(dx, dy);
    const step = Math.max(1.5, radiusImg * 0.25);
    const steps = Math.max(1, Math.ceil(dist / step));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      paintDab(p0.x + dx * t, p0.y + dy * t, radiusImg, targetVal);
    }
  };

  // Varinha Inteligente (Region Growing / Flood-Fill perceptual sobre os pixels RGB originais)
  const applySmartWand = (
    startX: number,
    startY: number,
    targetVal: 0 | 255
  ) => {
    const orig = origRgbRef.current;
    const mask = maskAlphaRef.current;
    const { w, h } = dimsRef.current;
    if (!orig || !mask) return;

    const sx = Math.round(startX);
    const sy = Math.round(startY);
    if (sx < 0 || sx >= w || sy < 0 || sy >= h) return;

    pushUndoSnapshot();

    const sIdx = (sy * w + sx) * 4;
    const sr = orig[sIdx];
    const sg = orig[sIdx + 1];
    const sb = orig[sIdx + 2];

    // Distância ponderada perceptual (olho humano é mais sensível ao verde)
    const tolSq = wandTolerance * wandTolerance * 3.1;
    const localStepSq = (wandTolerance * 0.72) ** 2 * 3.1;

    const total = w * h;
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const startFlat = sy * w + sx;
    visited[startFlat] = 1;
    queue[tail++] = startFlat;
    let filledCount = 0;

    while (head < tail) {
      const cur = queue[head++];
      mask[cur] = targetVal;
      filledCount++;

      const cx = cur % w;
      const cy = (cur - cx) / w;
      const cIdx = cur * 4;
      const cr = orig[cIdx];
      const cg = orig[cIdx + 1];
      const cb = orig[cIdx + 2];

      // 4-vizinhos para bordas precisas sem vazar por diagonais finas
      const neighbors = [
        cx > 0 ? cur - 1 : -1,
        cx + 1 < w ? cur + 1 : -1,
        cy > 0 ? cur - w : -1,
        cy + 1 < h ? cur + w : -1,
      ];

      for (let k = 0; k < 4; k++) {
        const n = neighbors[k];
        if (n < 0 || visited[n]) continue;

        const nIdx = n * 4;
        const nr = orig[nIdx];
        const ng = orig[nIdx + 1];
        const nb = orig[nIdx + 2];

        // Similaridade com a semente clicada E transição suave com o vizinho atual
        const drS = nr - sr;
        const dgS = ng - sg;
        const dbS = nb - sb;
        const distSeed = drS * drS * 0.9 + dgS * dgS * 1.2 + dbS * dbS * 0.9;

        if (distSeed <= tolSq) {
          const drL = nr - cr;
          const dgL = ng - cg;
          const dbL = nb - cb;
          const distLocal = drL * drL * 0.9 + dgL * dgL * 1.2 + dbL * dbL * 0.9;
          if (distLocal <= localStepSq * 2.2) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }
    }

    setLastWandPixels(filledCount);
    setIsDirty(true);
    renderComposite();
    emitCurrentMask(true);
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (viewMode !== "edit" || isInferring) return;

    // Pan com botão do meio, ferramenta Pan ou segurando Espaço
    if (e.button === 1 || tool === "pan" || isSpaceDown) {
      e.preventDefault();
      panningRef.current = true;
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (e.button !== 0) return;

    const pt = clientToImageCoords(e.clientX, e.clientY);
    if (!pt) return;

    if (tool === "wand-keep" || tool === "wand-erase") {
      applySmartWand(pt.x, pt.y, tool === "wand-keep" ? 255 : 0);
      return;
    }

    // Pincel Restaurar ou Apagar
    pushUndoSnapshot();
    drawingRef.current = true;
    lastImgPtRef.current = { x: pt.x, y: pt.y };
    e.currentTarget.setPointerCapture(e.pointerId);

    const radiusImg = (brushSize / 2) * pt.scaleX;
    paintDab(pt.x, pt.y, radiusImg, tool === "keep" ? 255 : 0);
    renderComposite();
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const stageRect = stageRef.current?.getBoundingClientRect();
    if (stageRect) {
      setCursorPos({
        x: e.clientX - stageRect.left,
        y: e.clientY - stageRect.top,
        visible: true,
      });
    }

    if (panningRef.current) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setPan({
        x: panStartRef.current.panX + dx,
        y: panStartRef.current.panY + dy,
      });
      return;
    }

    if (!drawingRef.current) return;
    const pt = clientToImageCoords(e.clientX, e.clientY);
    if (!pt) return;

    const radiusImg = (brushSize / 2) * pt.scaleX;
    const prev = lastImgPtRef.current ?? { x: pt.x, y: pt.y };
    paintStrokeSegment(prev, pt, radiusImg, tool === "keep" ? 255 : 0);
    lastImgPtRef.current = { x: pt.x, y: pt.y };
    renderComposite();
  };

  const handleStagePointerUp = () => {
    if (panningRef.current) {
      panningRef.current = false;
      return;
    }
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastImgPtRef.current = null;
    setIsDirty(true);
    emitCurrentMask(true);
  };

  const handleWheelZoom = (e: React.WheelEvent<HTMLDivElement>) => {
    if (viewMode !== "edit") return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setZoom((z) => Math.max(0.5, Math.min(5, Number((z * factor).toFixed(2)))));
  };

  const handleToggleCompare = () => {
    if (viewMode === "edit") {
      setCompareAfterUrl(exportCleanCompositeDataUrl());
      setViewMode("compare");
    } else {
      setViewMode("edit");
    }
  };

  const bgClass =
    inspectBg === "checker"
      ? "checkerboard-dark"
      : inspectBg === "white"
      ? "bg-white"
      : inspectBg === "black"
      ? "bg-black"
      : "bg-[#2563EB]";

  const isBrushTool = tool === "keep" || tool === "erase";
  const isWandTool = tool === "wand-keep" || tool === "wand-erase";
  const activeCursor =
    tool === "pan" || isSpaceDown
      ? "cursor-grab"
      : isWandTool
      ? "cursor-crosshair"
      : "cursor-none";

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-[#232B3E] bg-[#111520]">
      {/* Barra Principal de Ferramentas (Estilo Estúdio Limpo) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232B3E] bg-[#0D111A] px-3 py-2">
        {/* Grupo 1: 4 Ferramentas de Seleção/Pincel + Mover */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            onClick={() => {
              setViewMode("edit");
              setTool("keep");
            }}
            title="Pincel Restaurar: pinta para MANTER/RECUPERAR partes da imagem"
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-all ${
              viewMode === "edit" && tool === "keep"
                ? "bg-[#10B981] text-[#051B11] shadow-[0_0_16px_rgba(16,185,129,0.35)]"
                : "border border-[#232B3E] bg-[#111520] text-[#CBD5E1] hover:border-[#10B981]/50 hover:text-white"
            }`}
          >
            <Paintbrush className="h-3.5 w-3.5" />
            <span>Restaurar</span>
          </button>

          <button
            onClick={() => {
              setViewMode("edit");
              setTool("erase");
            }}
            title="Pincel Apagar: pinta para REMOVER manualmente restos de fundo"
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-all ${
              viewMode === "edit" && tool === "erase"
                ? "bg-[#EF4444] text-white shadow-[0_0_16px_rgba(239,68,68,0.35)]"
                : "border border-[#232B3E] bg-[#111520] text-[#CBD5E1] hover:border-[#EF4444]/50 hover:text-white"
            }`}
          >
            <Eraser className="h-3.5 w-3.5" />
            <span>Apagar</span>
          </button>

          <div className="mx-0.5 h-5 w-px bg-[#232B3E]" />

          <button
            onClick={() => {
              setViewMode("edit");
              setTool("wand-keep");
            }}
            title="Varinha Inteligente (Manter): clique em uma região da foto para recuperá-la inteira"
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-all ${
              viewMode === "edit" && tool === "wand-keep"
                ? "bg-[#06B6D4] text-[#041820] shadow-[0_0_16px_rgba(6,182,212,0.4)]"
                : "border border-[#232B3E] bg-[#111520] text-[#CBD5E1] hover:border-[#06B6D4]/50 hover:text-white"
            }`}
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span>Selecionar Manter</span>
          </button>

          <button
            onClick={() => {
              setViewMode("edit");
              setTool("wand-erase");
            }}
            title="Varinha Inteligente (Apagar): clique em um pedaço de fundo para apagar toda a região semelhante"
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-all ${
              viewMode === "edit" && tool === "wand-erase"
                ? "bg-[#F59E0B] text-[#1F1202] shadow-[0_0_16px_rgba(245,158,11,0.35)]"
                : "border border-[#232B3E] bg-[#111520] text-[#CBD5E1] hover:border-[#F59E0B]/50 hover:text-white"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Selecionar Apagar</span>
          </button>

          <button
            onClick={() => {
              setViewMode("edit");
              setTool("pan");
            }}
            title="Mover visualização (ou segure Espaço e arraste)"
            className={`rounded-lg p-1.5 transition-all ${
              viewMode === "edit" && tool === "pan"
                ? "bg-[#2563EB] text-white"
                : "border border-[#232B3E] bg-[#111520] text-[#94A3B8] hover:text-white"
            }`}
          >
            <Hand className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Grupo 2: Desfazer / Refazer / Reset / Comparar */}
        <div className="flex items-center gap-1">
          <button
            onClick={handleUndo}
            disabled={!canUndo}
            title="Desfazer (Ctrl+Z)"
            className="rounded-lg border border-[#232B3E] bg-[#111520] p-1.5 text-[#CBD5E1] hover:border-[#2563EB] disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={handleRedo}
            disabled={!canRedo}
            title="Refazer (Ctrl+Y)"
            className="rounded-lg border border-[#232B3E] bg-[#111520] p-1.5 text-[#CBD5E1] hover:border-[#2563EB] disabled:opacity-35"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={handleResetToAi}
            disabled={!isDirty}
            title="Voltar para o recorte original da IA"
            className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#111520] px-2 py-1.5 text-[11px] text-[#94A3B8] hover:border-[#2563EB] hover:text-white disabled:opacity-35"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset IA</span>
          </button>

          <div className="mx-0.5 h-5 w-px bg-[#232B3E]" />

          <button
            onClick={() => setShowMaskOverlay((v) => !v)}
            title="Ver áreas apagadas destacadas em vermelho"
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors ${
              showMaskOverlay
                ? "border-[#EF4444]/60 bg-[#EF4444]/20 text-[#FCA5A5]"
                : "border-[#232B3E] bg-[#111520] text-[#94A3B8] hover:text-white"
            }`}
          >
            <Eye className="h-3 w-3" />
            <span>Máscara</span>
          </button>

          <button
            onClick={handleToggleCompare}
            title="Alternar entre Editor e Comparador Antes/Depois"
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
              viewMode === "compare"
                ? "border-[#2563EB] bg-[#2563EB] text-white"
                : "border-[#232B3E] bg-[#111520] text-[#CBD5E1] hover:border-[#2563EB]"
            }`}
          >
            <Columns2 className="h-3 w-3" />
            <span>{viewMode === "compare" ? "Voltar ao Editor" : "Antes/Depois"}</span>
          </button>
        </div>
      </div>

      {/* Sub-barra Contextual (Ajustes da ferramenta ativa + Zoom + Fundo de Inspeção) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232B3E] bg-[#111520] px-3 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-4">
          {isBrushTool && (
            <>
              <label className="flex items-center gap-2 text-[#94A3B8]">
                <span>Pincel</span>
                <input
                  type="range"
                  min={6}
                  max={140}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="w-24"
                />
                <span className="font-mono-tech w-9 text-[#60A5FA]">
                  {brushSize}px
                </span>
              </label>

              <label className="flex items-center gap-2 text-[#94A3B8]">
                <span>Suavidade</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={brushSoftness}
                  onChange={(e) => setBrushSoftness(Number(e.target.value))}
                  className="w-20"
                />
                <span className="font-mono-tech w-8 text-[#CBD5E1]">
                  {brushSoftness}%
                </span>
              </label>
            </>
          )}

          {isWandTool && (
            <label className="flex items-center gap-2 text-[#94A3B8]">
              <span>Tolerância de Cor</span>
              <input
                type="range"
                min={8}
                max={75}
                value={wandTolerance}
                onChange={(e) => setWandTolerance(Number(e.target.value))}
                className="w-28"
              />
              <span className="font-mono-tech w-7 text-[#06B6D4]">
                {wandTolerance}
              </span>
              <span className="text-[10px] text-[#64748B]">
                (Clique na região para{" "}
                {tool === "wand-keep" ? "recuperar" : "apagar"})
              </span>
            </label>
          )}

          {tool === "pan" && (
            <span className="text-[#94A3B8]">
              Arraste a imagem para navegar • Use a roda do mouse para dar zoom
            </span>
          )}
        </div>

        {/* Zoom + Fundo de inspeção */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-lg border border-[#232B3E] bg-[#090B10] px-1 py-0.5">
            <button
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              className="rounded p-1 text-[#94A3B8] hover:text-white"
              title="Diminuir zoom"
            >
              <ZoomOut className="h-3 w-3" />
            </button>
            <span className="font-mono-tech w-10 text-center text-[10px] text-[#CBD5E1]">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => setZoom((z) => Math.min(5, Number((z + 0.25).toFixed(2))))}
              className="rounded p-1 text-[#94A3B8] hover:text-white"
              title="Aumentar zoom"
            >
              <ZoomIn className="h-3 w-3" />
            </button>
            <button
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="rounded p-1 text-[#94A3B8] hover:text-white"
              title="Ajustar à tela"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
          </div>

          <div className="flex items-center gap-0.5 rounded-lg border border-[#232B3E] bg-[#090B10] p-0.5 text-[10px]">
            {(
              [
                ["checker", "Xadrez"],
                ["white", "Branco"],
                ["black", "Preto"],
                ["cobalt", "Azul"],
              ] as const
            ).map(([bg, label]) => (
              <button
                key={bg}
                onClick={() => onInspectBgChange(bg)}
                className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                  inspectBg === bg
                    ? "bg-[#2563EB] text-white"
                    : "text-[#94A3B8] hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Palco Central Interativo */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {viewMode === "compare" ? (
          <div className="h-full w-full p-3">
            <BeforeAfterSlider
              beforeUrl={originalDataUrl}
              afterUrl={compareAfterUrl || originalDataUrl}
              inspectBg={inspectBg}
              beforeLabel="Foto Original"
              afterLabel={isDirty ? "Recorte Refinado" : "Recorte IA"}
            />
          </div>
        ) : (
          <div
            ref={stageRef}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerUp}
            onPointerLeave={() =>
              setCursorPos((p) => ({ ...p, visible: false }))
            }
            onWheel={handleWheelZoom}
            className={`relative flex h-full w-full select-none items-center justify-center overflow-hidden ${bgClass} ${activeCursor}`}
          >
            <canvas
              ref={displayCanvasRef}
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: "center center",
                maxWidth: "94%",
                maxHeight: "94%",
                objectFit: "contain",
              }}
              className="rounded-lg shadow-2xl"
            />

            {/* Cursor visual do pincel */}
            {cursorPos.visible && isBrushTool && !isSpaceDown && (
              <div
                style={{
                  left: cursorPos.x,
                  top: cursorPos.y,
                  width: brushSize,
                  height: brushSize,
                  transform: "translate(-50%, -50%)",
                }}
                className={`pointer-events-none absolute rounded-full border-2 shadow-[0_0_8px_rgba(0,0,0,0.85)] ${
                  tool === "keep"
                    ? "border-[#10B981] bg-[#10B981]/15"
                    : "border-[#EF4444] bg-[#EF4444]/15"
                }`}
              />
            )}
          </div>
        )}

        {/* Overlay de processamento IA */}
        {isInferring && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090B10]/80 backdrop-blur-xs">
            <Loader2 className="mb-2 h-8 w-8 animate-spin text-[#06B6D4]" />
            <p className="text-sm font-medium text-white">
              Recortando com IA local na GPU...
            </p>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Em seguida você pode ajustar qualquer detalhe com pincel ou varinha.
            </p>
          </div>
        )}
      </div>

      {/* Rodapé informativo */}
      <div className="font-mono-tech flex flex-wrap items-center justify-between gap-2 border-t border-[#232B3E] bg-[#0D111A] px-3.5 py-1.5 text-[10px] text-[#94A3B8]">
        <div className="flex items-center gap-3">
          {providerBadge ? (
            <span className="text-[#06B6D4]">{providerBadge}</span>
          ) : (
            <span>Modo manual pronto • ou clique em "Recortar com IA"</span>
          )}
          {isDirty && (
            <span className="rounded bg-[#10B981]/15 px-1.5 py-0.5 text-[#34D399]">
              Editado manualmente
            </span>
          )}
          {lastWandPixels !== null && (
            <span className="text-[#CBD5E1]">
              Varinha: {lastWandPixels.toLocaleString("pt-BR")} px ajustados
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <span>Atalhos: Ctrl+Z • [ ] pincel • Espaço+Arrastar • Scroll zoom</span>
          {dimensionsLabel && (
            <span className="text-[#60A5FA]">{dimensionsLabel}</span>
          )}
          {canvasDims.w > 0 && !dimensionsLabel && (
            <span>
              {canvasDims.w}×{canvasDims.h}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
