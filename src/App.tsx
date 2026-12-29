import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Update } from "@tauri-apps/plugin-updater";
import { Sidebar } from "./components/Sidebar";
import { ImageConverterView } from "./features/ImageConverterView";
import { ProductStandardizerView } from "./features/ProductStandardizerView";
import { AiStudioView } from "./features/AiStudioView";
import { DocumentConverterView } from "./features/DocumentConverterView";
import { SecurityUpdatesView } from "./features/SecurityUpdatesView";
import {
  checkForGitHubUpdate,
  getSystemSecurityInfo,
  inspectDocuments,
  inspectImages,
  pickImageFiles,
} from "./lib/tauriApi";
import type {
  ActiveTab,
  BatchProgressEvent,
  DocInfo,
  ImageInfo,
  SystemSecurityInfo,
} from "./types/cobalt";

const DOC_EXTENSIONS = new Set([
  "pdf",
  "docx",
  "doc",
  "pptx",
  "ppt",
  "xlsx",
  "xls",
  "odt",
  "ods",
  "odp",
  "rtf",
  "md",
  "markdown",
  "html",
  "htm",
  "txt",
]);

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("converter");
  const [files, setFiles] = useState<ImageInfo[]>([]);
  const [docs, setDocs] = useState<DocInfo[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [outputDir, setOutputDir] = useState<string>("");
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isLoadingDocs, setIsLoadingDocs] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState<BatchProgressEvent | null>(null);
  const [sysInfo, setSysInfo] = useState<SystemSecurityInfo | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);

  const ingestPaths = useCallback(async (paths: string[]) => {
    if (!paths || paths.length === 0) return;
    setIsLoadingFiles(true);
    try {
      const inspected = await inspectImages(paths);
      setFiles((prev) => {
        const existing = new Set(prev.map((f) => f.path));
        const unique = inspected.filter((f) => !existing.has(f.path));
        const merged = [...prev, ...unique];
        if (!selectedPath && merged.length > 0) {
          setSelectedPath(merged[0].path);
        }
        return merged;
      });
    } catch (err) {
      console.error("Erro ao inspecionar imagens:", err);
    } finally {
      setIsLoadingFiles(false);
    }
  }, [selectedPath]);

  const ingestDocs = useCallback(async (paths: string[]) => {
    if (!paths || paths.length === 0) return;
    setIsLoadingDocs(true);
    try {
      const inspected = await inspectDocuments(paths);
      setDocs((prev) => {
        const existing = new Set(prev.map((d) => d.path));
        return [...prev, ...inspected.filter((d) => !existing.has(d.path))];
      });
    } catch (err) {
      console.error("Erro ao inspecionar documentos:", err);
    } finally {
      setIsLoadingDocs(false);
    }
  }, []);

  const ingestDropped = useCallback(
    async (paths: string[]) => {
      const docPaths: string[] = [];
      const imgPaths: string[] = [];
      for (const p of paths) {
        const ext = p.split(".").pop()?.toLowerCase() ?? "";
        if (DOC_EXTENSIONS.has(ext)) docPaths.push(p);
        else imgPaths.push(p);
      }
      if (imgPaths.length > 0) await ingestPaths(imgPaths);
      if (docPaths.length > 0) await ingestDocs(docPaths);
    },
    [ingestDocs, ingestPaths]
  );

  // Informações do sistema + verificação silenciosa de update (ignora se offline)
  useEffect(() => {
    getSystemSecurityInfo()
      .then(setSysInfo)
      .catch(() => {});

    checkForGitHubUpdate()
      .then((upd) => {
        if (upd) setAvailableUpdate(upd);
      })
      .catch(() => {
        // Silencioso quando offline ou antes de configurar o repo GitHub
      });
  }, []);

  // Eventos de progresso do backend Rust
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<BatchProgressEvent>("cobalt://batch-progress", (event) => {
      setProgress(event.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Drag & Drop nativo do Windows via Tauri v2
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "over") {
          setIsDragging(true);
        } else if (event.payload.type === "drop") {
          setIsDragging(false);
          ingestDropped(event.payload.paths);
        } else {
          setIsDragging(false);
        }
      })
      .then((fn) => {
        unlisten = fn;
      });

    return () => {
      if (unlisten) unlisten();
    };
  }, [ingestDropped]);

  const handleAddFiles = async () => {
    const picked = await pickImageFiles();
    await ingestPaths(picked);
  };

  const handleRemoveFile = (path: string) => {
    setFiles((prev) => {
      const next = prev.filter((f) => f.path !== path);
      if (selectedPath === path) {
        setSelectedPath(next[0]?.path ?? null);
      }
      return next;
    });
  };

  const handleClearAll = () => {
    setFiles([]);
    setSelectedPath(null);
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#090B10] text-[#F8FAFC]">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        queueCount={files.length}
        sysInfo={sysInfo}
        hasUpdateAvailable={Boolean(availableUpdate)}
      />

      <main className="relative flex-1 overflow-hidden">
        {activeTab === "converter" && (
          <ImageConverterView
            files={files}
            selectedPath={selectedPath}
            outputDir={outputDir}
            isLoadingFiles={isLoadingFiles}
            isDragging={isDragging}
            progress={progress}
            onSetOutputDir={setOutputDir}
            onAddFiles={handleAddFiles}
            onSelectFile={setSelectedPath}
            onRemoveFile={handleRemoveFile}
            onClearAll={handleClearAll}
          />
        )}

        {activeTab === "standardizer" && (
          <ProductStandardizerView
            files={files}
            selectedPath={selectedPath}
            outputDir={outputDir}
            isLoadingFiles={isLoadingFiles}
            isDragging={isDragging}
            progress={progress}
            onSetOutputDir={setOutputDir}
            onAddFiles={handleAddFiles}
            onSelectFile={setSelectedPath}
            onRemoveFile={handleRemoveFile}
            onClearAll={handleClearAll}
          />
        )}

        {activeTab === "ai-studio" && (
          <AiStudioView
            files={files}
            selectedPath={selectedPath}
            outputDir={outputDir}
            isLoadingFiles={isLoadingFiles}
            isDragging={isDragging}
            progress={progress}
            onSetOutputDir={setOutputDir}
            onAddFiles={handleAddFiles}
            onSelectFile={setSelectedPath}
            onRemoveFile={handleRemoveFile}
            onClearAll={handleClearAll}
          />
        )}

        {activeTab === "documents" && (
          <DocumentConverterView
            docs={docs}
            imagesQueue={files}
            outputDir={outputDir}
            isLoadingDocs={isLoadingDocs}
            progress={progress}
            onSetOutputDir={setOutputDir}
            onAddDocs={ingestDocs}
            onRemoveDoc={(p) =>
              setDocs((prev) => prev.filter((d) => d.path !== p))
            }
            onClearDocs={() => setDocs([])}
            onAddImages={handleAddFiles}
          />
        )}

        {activeTab === "security" && (
          <SecurityUpdatesView
            sysInfo={sysInfo}
            availableUpdate={availableUpdate}
            onUpdateFound={setAvailableUpdate}
          />
        )}
      </main>
    </div>
  );
}
