import { useState } from "react";
import {
  CheckCircle2,
  Download,
  FileLock2,
  GitBranch,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import type { Update } from "@tauri-apps/plugin-updater";
import { checkForGitHubUpdate, relaunchApp } from "../lib/tauriApi";
import type { SystemSecurityInfo } from "../types/cobalt";

interface SecurityUpdatesViewProps {
  sysInfo: SystemSecurityInfo | null;
  availableUpdate: Update | null;
  onUpdateFound: (update: Update | null) => void;
}

export function SecurityUpdatesView({
  sysInfo,
  availableUpdate,
  onUpdateFound,
}: SecurityUpdatesViewProps) {
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [downloadPct, setDownloadPct] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const handleCheckUpdate = async () => {
    setChecking(true);
    setStatusMessage(null);
    try {
      const update = await checkForGitHubUpdate();
      onUpdateFound(update);
      if (update) {
        setStatusMessage(
          `Nova versão v${update.version} encontrada no GitHub Releases!`
        );
      } else {
        setStatusMessage("Você já está usando a versão mais recente.");
      }
    } catch (err) {
      setStatusMessage(
        `Sem conexão ou repositório GitHub ainda não configurado (${String(err)}). O aplicativo continua funcionando 100% offline.`
      );
    } finally {
      setChecking(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!availableUpdate) return;
    setInstalling(true);
    setDownloadPct(0);
    let downloaded = 0;
    let total = 0;

    try {
      await availableUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total > 0) {
            setDownloadPct(Math.min(100, Math.round((downloaded / total) * 100)));
          }
        } else if (event.event === "Finished") {
          setDownloadPct(100);
        }
      });
      await relaunchApp();
    } catch (err) {
      setStatusMessage(`Erro ao aplicar atualização: ${String(err)}`);
      setInstalling(false);
    }
  };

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
    <div className="h-full overflow-y-auto p-6">
      <div className="mb-6">
        <h2 className="text-xl font-semibold tracking-tight text-[#F8FAFC]">
          Segurança de Arquivos & Auto-Atualização
        </h2>
        <p className="text-xs text-[#94A3B8]">
          Blindagem local para seus arquivos de design e atualizações assinadas
          diretamente via GitHub Releases.
        </p>
      </div>

      {/* Auto-Updater Card */}
      <div className="mb-6 rounded-2xl border border-[#2563EB]/35 bg-[#111520] p-5">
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
                Versão instalada: v{sysInfo?.version ?? "0.1.0"} • Verificação
                criptográfica Ed25519
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {availableUpdate ? (
              <button
                onClick={handleInstallUpdate}
                disabled={installing}
                className="inline-flex items-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-50"
              >
                {installing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                <span>
                  {installing
                    ? `Baixando (${downloadPct}%)...`
                    : `Baixar e Instalar v${availableUpdate.version}`}
                </span>
              </button>
            ) : (
              <button
                onClick={handleCheckUpdate}
                disabled={checking}
                className="inline-flex items-center gap-2 rounded-xl border border-[#232B3E] bg-[#181E2E] px-4 py-2 text-xs font-medium text-[#F8FAFC] hover:border-[#2563EB]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-[#60A5FA] ${
                    checking ? "animate-spin" : ""
                  }`}
                />
                <span>
                  {checking ? "Verificando..." : "Verificar no GitHub"}
                </span>
              </button>
            )}
          </div>
        </div>

        {statusMessage && (
          <div className="mt-4 rounded-xl border border-[#232B3E] bg-[#090B10] px-3.5 py-2.5 text-xs text-[#CBD5E1]">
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
  );
}
