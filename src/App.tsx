import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Sidebar } from "./components/Sidebar";
import { ImageConverterView } from "./features/ImageConverterView";
import { ProductStandardizerView } from "./features/ProductStandardizerView";
import { AiStudioView } from "./features/AiStudioView";
import { SecurityUpdatesView } from "./features/SecurityUpdatesView";
import {
  checkChannelUpdate,
  getSystemSecurityInfo,
  inspectImages,
  pickImageFiles,
} from "./lib/tauriApi";
import type {
  ActiveTab,
  BatchProgressEvent,
  ChannelUpdateInfo,
  ImageInfo,
  SystemSecurityInfo,
  UpdateChannel,
} from "./types/cobalt";

const CHANNEL_STORAGE_KEY = "cobalt_studio_update_channel_v1";

function loadSavedChannel(): UpdateChannel {
  try {
    return localStorage.getItem(CHANNEL_STORAGE_KEY) === "beta"
      ? "beta"
      : "stable";
  } catch {
    return "stable";
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("converter");
  const [files, setFiles] = useState<ImageInfo[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [outputDir, setOutputDir] = useState<string>("");
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState<BatchProgressEvent | null>(null);
  const [sysInfo, setSysInfo] = useState<SystemSecurityInfo | null>(null);
  const [updateChannel, setUpdateChannel] =
    useState<UpdateChannel>(loadSavedChannel);
  const [availableUpdate, setAvailableUpdate] =
    useState<ChannelUpdateInfo | null>(null);

  const handleChangeChannel = (next: UpdateChannel) => {
    setUpdateChannel(next);
    try {
      localStorage.setItem(CHANNEL_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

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

  // Informações do sistema + verificação silenciosa de update (ignora se offline)
  useEffect(() => {
    getSystemSecurityInfo()
      .then(setSysInfo)
      .catch(() => {});

    checkChannelUpdate(updateChannel, false)
      .then((info) => {
        if (info.available) setAvailableUpdate(info);
      })
      .catch(() => {
        // Silencioso quando offline
      });
  }, [updateChannel]);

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
          ingestPaths(event.payload.paths);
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
  }, [ingestPaths]);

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
        hasUpdateAvailable={Boolean(availableUpdate?.available)}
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

        {activeTab === "security" && (
          <SecurityUpdatesView
            sysInfo={sysInfo}
            updateChannel={updateChannel}
            onChangeChannel={handleChangeChannel}
            availableUpdate={availableUpdate}
            onUpdateFound={setAvailableUpdate}
          />
        )}
      </main>
    </div>
  );
}
