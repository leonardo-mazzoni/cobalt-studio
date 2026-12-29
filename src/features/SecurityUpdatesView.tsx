import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileLock2,
  FlaskConical,
  FolderOpen,
  GitBranch,
  HardDrive,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  WifiOff,
} from "lucide-react";
import {
  checkChannelUpdate,
  clearAppLogs,
  exportDiagnosticLogs,
  getAppLogs,
  getLogsFolder,
  installPendingUpdate,
  openExternalUrl,
  openOutputFolder,
  relaunchApp,
} from "../lib/tauriApi";
import type {
  ChannelUpdateInfo,
  LogEntry,
  SystemSecurityInfo,
  UpdateChannel,
  UpdateDownloadProgress,
} from "../types/cobalt";

interface SecurityUpdatesViewProps {
  sysInfo: SystemSecurityInfo | null;
  updateChannel: UpdateChannel;
  onChangeChannel: (channel: UpdateChannel) => void;
  availableUpdate: ChannelUpdateInfo | null;
  onUpdateFound: (update: ChannelUpdateInfo | null) => void;
  initialSubTab?: "overview" | "logs";
}

const RELEASES_PAGE_URL =
  "https://github.com/leonardo-mazzoni/cobalt-studio/releases";

export function SecurityUpdatesView({
  sysInfo,
  updateChannel,
  onChangeChannel,
  availableUpdate,
  onUpdateFound,
  initialSubTab = "overview",
}: SecurityUpdatesViewProps) {
  const [subTab, setSubTab] = useState<"overview" | "logs">(initialSubTab);
  const [allowSwitch, setAllowSwitch] = useState(false);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [downloadPct, setDownloadPct] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Logs state
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<"ALL" | "ERROR" | "WARN" | "INFO">(
    "ALL"
  );
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logBanner, setLogBanner] = useState<string | null>(null);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const refreshLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const items = await getAppLogs(300);
      setLogs(items);
    } catch (err) {
      setLogBanner(`Erro ao carregar logs: ${String(err)}`);
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    if (subTab === "logs") {
      refreshLogs();
    }
  }, [subTab, refreshLogs]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<UpdateDownloadProgress>(
      "cobalt://update-download-progress",
      (ev) => {
        setDownloadPct(ev.payload.percent);
      }
    ).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleSelectChannel = (next: UpdateChannel) => {
    onChangeChannel(next);
    onUpdateFound(null);
    setStatusMessage(
      next === "beta"
        ? "Canal Beta (Pre-release) selecionado. Clique em Verificar no GitHub para buscar versões beta de teste."
        : "Canal Estável (Oficial) selecionado. Apenas versões oficiais recomendadas serão buscadas."
    );
  };

  const handleCheckUpdate = async () => {
    setChecking(true);
    setStatusMessage(null);
    try {
      const info = await checkChannelUpdate(updateChannel, allowSwitch);
      if (info.available && info.targetVersion) {
        onUpdateFound(info);
        const tagType = info.isPrerelease ? "Beta (Pre-release)" : "Oficial";
        setStatusMessage(
          info.isDowngrade
            ? `Troca de canal disponível: v${info.targetVersion} (${tagType}) pronta para instalar.`
            : `Nova versão v${info.targetVersion} (${tagType}) encontrada no GitHub Releases!`
        );
      } else {
        onUpdateFound(null);
        setStatusMessage(
          updateChannel === "beta"
            ? `Você já está na versão mais recente do canal Beta (v${info.currentVersion}).`
            : `Você já está na versão oficial mais recente (v${info.currentVersion}).`
        );
      }
    } catch (err) {
      setStatusMessage(
        `Não foi possível consultar o GitHub (${String(err)}). O aplicativo continua funcionando 100% offline.`
      );
    } finally {
      setChecking(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!availableUpdate?.available) return;
    setInstalling(true);
    setDownloadPct(0);
    try {
      await installPendingUpdate();
      await relaunchApp();
    } catch (err) {
      setStatusMessage(`Erro ao aplicar atualização: ${String(err)}`);
      setInstalling(false);
    }
  };

  const handleExportLogs = async () => {
    setLogBanner(null);
    try {
      const saved = await exportDiagnosticLogs();
      if (saved) {
        setLogBanner(`Relatório de diagnóstico salvo em: ${saved}`);
      }
    } catch (err) {
      setLogBanner(`Falha ao exportar logs: ${String(err)}`);
    }
  };

  const handleCopyLogs = async () => {
    const text = filteredLogs
      .map(
        (l) =>
          `[${l.timestamp}] [${l.level}] [${l.module}] ${l.message}${
            l.details ? `\n  | ${l.details}` : ""
          }`
      )
      .join("\n");
    try {
      await navigator.clipboard.writeText(text || "(Sem logs)");
      setLogBanner("Logs copiados para a área de transferência!");
    } catch {
      setLogBanner("Não foi possível copiar — use Exportar (.txt).");
    }
  };

  const handleClearLogs = async () => {
    await clearAppLogs();
    setLogs([]);
    setLogBanner("Histórico de logs limpo.");
  };

  const filteredLogs = logs.filter((l) =>
    logFilter === "ALL" ? true : l.level === logFilter
  );

  const securityPillars = [
    {
      icon: WifiOff,
      title: "Processamento 100% Offline",
      desc: "Nenhuma imagem, metadado ou arquivo do usuário é enviado para servidores externos. Funciona sem internet.",
    },
    {
      icon: FileLock2,
      title: "Remoção Automática de EXIF / GPS",
      desc: "Ao recodificar imagens em Rust, metadados ocultos de câmera, localização GPS e software são limpos automaticamente.",
    },
    {
      icon: HardDrive,
      title: "Escrita Atômica + Originais Intactos",
      desc: "Grava em arquivo temporário com flush antes de renomear e bloqueia sobrescrita acidental dos arquivos originais.",
    },
    {
      icon: ShieldCheck,
      title: "Proteção contra Imagens Maliciosas",
      desc: `Limites rígidos contra decompression bombs (${sysInfo?.maxDimensionPx ?? 24000}px máx., ${sysInfo?.maxDecodeRamMb ?? 512} MB RAM máx., ${sysInfo?.maxFileMb ?? 150} MB/arquivo) + validação SHA-256.`,
    },
  ];

  return (
    <div className="flex h-full flex-col overflow-hidden p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#F8FAFC]">
            Segurança, Atualizações & Logs
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Blindagem local, canais Estável/Beta assinados com Ed25519 e logs
            técnicos exportáveis para diagnóstico.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-xl border border-[#232B3E] bg-[#111520] p-1">
            <button
              onClick={() => setSubTab("overview")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                subTab === "overview"
                  ? "bg-[#2563EB] text-white"
                  : "text-[#94A3B8] hover:text-white"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Segurança & Update</span>
            </button>
            <button
              onClick={() => setSubTab("logs")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                subTab === "logs"
                  ? "bg-[#2563EB] text-white"
                  : "text-[#94A3B8] hover:text-white"
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>Logs & Diagnóstico</span>
            </button>
          </div>

          <button
            onClick={() => openExternalUrl(RELEASES_PAGE_URL)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#232B3E] bg-[#111520] px-3 py-2 text-xs font-medium text-[#60A5FA] hover:border-[#2563EB]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Releases</span>
          </button>
        </div>
      </div>

      {subTab === "overview" ? (
        <div className="flex-1 overflow-y-auto">
          {/* Auto-Updater Card com Seletor de Canal */}
          <div className="mb-6 space-y-4 rounded-2xl border border-[#2563EB]/35 bg-[#111520] p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#2563EB]/20 text-[#60A5FA]">
                  <GitBranch className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">
                    Atualizações Automáticas via GitHub Releases
                  </h3>
                  <p className="font-mono-tech text-xs text-[#94A3B8]">
                    Versão instalada: v{sysInfo?.version ?? "0.2.5-beta.3"} •
                    Assinatura Ed25519 obrigatória
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {availableUpdate?.available && availableUpdate.targetVersion ? (
                  <button
                    onClick={handleInstallUpdate}
                    disabled={installing}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-[0_0_20px_rgba(37,99,235,0.35)] hover:bg-[#3B82F6] disabled:opacity-50"
                  >
                    {installing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    <span>
                      {installing
                        ? `Baixando (${downloadPct}%)...`
                        : `Baixar e Instalar v${availableUpdate.targetVersion}`}
                    </span>
                  </button>
                ) : (
                  <button
                    onClick={handleCheckUpdate}
                    disabled={checking}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`}
                    />
                    <span>
                      {checking ? "Verificando..." : "Verificar no GitHub"}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Seletor de Canal */}
            <div className="grid grid-cols-1 gap-3 border-t border-[#232B3E] pt-4 sm:grid-cols-2">
              <button
                onClick={() => handleSelectChannel("stable")}
                className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all ${
                  updateChannel === "stable"
                    ? "border-[#2563EB] bg-[#2563EB]/15 text-white"
                    : "border-[#232B3E] bg-[#090B10] text-[#94A3B8] hover:border-[#3B82F6]/40"
                }`}
              >
                <div
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                    updateChannel === "stable"
                      ? "bg-[#2563EB] text-white"
                      : "bg-[#181E2E] text-[#64748B]"
                  }`}
                >
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold">Canal Estável (Oficial)</p>
                  <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                    Recomendado para uso diário. Recebe apenas versões oficiais
                    testadas (<code>Latest</code>).
                  </p>
                </div>
              </button>

              <button
                onClick={() => handleSelectChannel("beta")}
                className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all ${
                  updateChannel === "beta"
                    ? "border-[#06B6D4] bg-[#06B6D4]/15 text-white"
                    : "border-[#232B3E] bg-[#090B10] text-[#94A3B8] hover:border-[#06B6D4]/40"
                }`}
              >
                <div
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                    updateChannel === "beta"
                      ? "bg-[#06B6D4] text-[#090B10]"
                      : "bg-[#181E2E] text-[#64748B]"
                  }`}
                >
                  <FlaskConical className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold">
                    Canal Beta (Pre-release)
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                    Acesso antecipado a recursos novos em teste (ex.:{" "}
                    <code>v0.2.5-beta</code>) com verificação Ed25519.
                  </p>
                </div>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#94A3B8]">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={allowSwitch}
                  onChange={(e) => setAllowSwitch(e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
                <span>
                  Permitir trocar de canal (ex.: voltar de uma Beta para a
                  Estável)
                </span>
              </label>
              <span className="font-mono-tech text-[10px] text-[#64748B]">
                Modelos de IA em AppData são preservados
              </span>
            </div>

            {installing && (
              <div className="h-2 overflow-hidden rounded-full bg-[#090B10]">
                <div
                  className="h-full bg-gradient-to-r from-[#2563EB] to-[#06B6D4] transition-all"
                  style={{ width: `${downloadPct}%` }}
                />
              </div>
            )}

            {statusMessage && (
              <div className="rounded-xl border border-[#232B3E] bg-[#090B10] px-3.5 py-2.5 text-xs text-[#CBD5E1]">
                {statusMessage}
              </div>
            )}
          </div>

          {/* Security Pillars */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {securityPillars.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="rounded-2xl border border-[#232B3E] bg-[#111520] p-5"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#10B981]/15 text-[#34D399]">
                      <Icon className="h-4 w-4" />
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#34D399]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Ativo
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#94A3B8]">
                    {item.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* SUB-TAB: LOGS & DIAGNÓSTICO */
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#232B3E] bg-[#111520] p-3">
            <div className="flex items-center gap-1.5">
              {(["ALL", "ERROR", "WARN", "INFO"] as const).map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => setLogFilter(lvl)}
                  className={`font-mono-tech rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                    logFilter === lvl
                      ? "bg-[#2563EB] text-white"
                      : "bg-[#090B10] text-[#94A3B8] hover:text-white"
                  }`}
                >
                  {lvl === "ALL" ? `Todos (${logs.length})` : lvl}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={refreshLogs}
                className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#CBD5E1] hover:border-[#2563EB]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loadingLogs ? "animate-spin" : ""}`}
                />
                <span>Atualizar</span>
              </button>
              <button
                onClick={handleCopyLogs}
                className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#CBD5E1] hover:border-[#2563EB]"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Copiar</span>
              </button>
              <button
                onClick={handleExportLogs}
                className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#3B82F6]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Exportar Relatório (.txt)</span>
              </button>
              <button
                onClick={async () => {
                  const dir = await getLogsFolder();
                  await openOutputFolder(dir);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#60A5FA] hover:border-[#2563EB]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>Pasta</span>
              </button>
              <button
                onClick={handleClearLogs}
                className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#94A3B8] hover:border-[#EF4444]/40 hover:text-[#FCA5A5]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {logBanner && (
            <div className="rounded-xl border border-[#2563EB]/40 bg-[#2563EB]/10 px-3.5 py-2 text-xs text-[#93C5FD]">
              {logBanner}
            </div>
          )}

          <div className="flex-1 space-y-2 overflow-y-auto rounded-2xl border border-[#232B3E] bg-[#090B10] p-4">
            {filteredLogs.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center text-xs text-[#64748B]">
                <Terminal className="mb-2 h-7 w-7 text-[#334155]" />
                <p>Nenhum registro encontrado para este filtro.</p>
                <p className="mt-1">
                  Erros de conversão, IA local e atualizações aparecem aqui
                  automaticamente com o módulo exato e detalhes técnicos.
                </p>
              </div>
            ) : (
              filteredLogs.map((entry, idx) => {
                const isErr = entry.level === "ERROR";
                const isWarn = entry.level === "WARN";
                return (
                  <div
                    key={`${entry.timestamp}-${idx}`}
                    className={`rounded-xl border p-3 ${
                      isErr
                        ? "border-[#EF4444]/35 bg-[#EF4444]/8"
                        : isWarn
                        ? "border-[#F59E0B]/35 bg-[#F59E0B]/8"
                        : "border-[#232B3E] bg-[#111520]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {isErr ? (
                          <AlertCircle className="h-3.5 w-3.5 text-[#EF4444]" />
                        ) : isWarn ? (
                          <AlertTriangle className="h-3.5 w-3.5 text-[#F59E0B]" />
                        ) : (
                          <Info className="h-3.5 w-3.5 text-[#60A5FA]" />
                        )}
                        <span className="font-mono-tech text-[11px] font-semibold text-[#60A5FA]">
                          {entry.module}
                        </span>
                      </div>
                      <span className="font-mono-tech text-[10px] text-[#64748B]">
                        {new Date(entry.timestamp).toLocaleString("pt-BR")}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-[#F8FAFC]">
                      {entry.message}
                    </p>
                    {entry.details && (
                      <pre className="font-mono-tech mt-2 overflow-x-auto rounded-lg bg-[#090B10]/90 p-2 text-[10px] text-[#94A3B8]">
                        {entry.details}
                      </pre>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
