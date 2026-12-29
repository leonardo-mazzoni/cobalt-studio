import {
  ArrowLeftRight,
  Cpu,
  FileText,
  LayoutGrid,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from "lucide-react";
import cobaltLogo from "../assets/cobalt-logo.png";
import type { ActiveTab, SystemSecurityInfo } from "../types/cobalt";

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  queueCount: number;
  sysInfo: SystemSecurityInfo | null;
  hasUpdateAvailable: boolean;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  queueCount,
  sysInfo,
  hasUpdateAvailable,
}: SidebarProps) {
  const navItems: {
    id: ActiveTab;
    label: string;
    subtitle: string;
    icon: typeof ArrowLeftRight;
    badge?: string;
  }[] = [
    {
      id: "converter",
      label: "Conversor",
      subtitle: "JPG • PNG • WebP • SVG • ICO",
      icon: ArrowLeftRight,
      badge: queueCount > 0 ? String(queueCount) : undefined,
    },
    {
      id: "standardizer",
      label: "Padronizador",
      subtitle: "Catálogo & fotos de produto",
      icon: LayoutGrid,
    },
    {
      id: "ai-studio",
      label: "Estúdio IA",
      subtitle: "Fundo • Borracha • 2×",
      icon: Sparkles,
      badge: "GPU",
    },
    {
      id: "documents",
      label: "Documentos & PDF",
      subtitle: "PDF • DOCX • PPTX • MD",
      icon: FileText,
      badge: "Beta",
    },
    {
      id: "security",
      label: "Segurança & Update",
      subtitle: "Offline • EXIF • GitHub",
      icon: ShieldCheck,
      badge: hasUpdateAvailable ? "Novo" : undefined,
    },
  ];

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-[#232B3E] bg-[#111520]">
      {/* Brand Header */}
      <div className="flex items-center gap-3 border-b border-[#232B3E] px-5 py-5">
        <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-[#2563EB]/40 bg-[#090B10] shadow-[0_0_20px_rgba(37,99,235,0.28)]">
          <img
            src={cobaltLogo}
            alt="Cobalt Studio"
            className="h-full w-full object-cover"
          />
        </div>
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold tracking-tight text-[#F8FAFC]">
            Cobalt Studio
          </h1>
          <p className="font-mono-tech text-[11px] text-[#60A5FA]">
            v{sysInfo?.version ?? "0.1.0"} • Rust Core
          </p>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1.5 overflow-y-auto p-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`group flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-left transition-all ${
                active
                  ? "border border-[#2563EB]/50 bg-[#2563EB]/15 text-white shadow-[0_0_24px_rgba(37,99,235,0.14)]"
                  : "border border-transparent text-[#94A3B8] hover:bg-[#181E2E] hover:text-[#F8FAFC]"
              }`}
            >
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
                  active
                    ? "bg-[#2563EB] text-white"
                    : "bg-[#181E2E] text-[#94A3B8] group-hover:text-[#60A5FA]"
                }`}
              >
                <Icon className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-medium">
                    {item.label}
                  </span>
                  {item.badge && (
                    <span
                      className={`font-mono-tech rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        item.badge === "Novo"
                          ? "bg-[#06B6D4]/20 text-[#06B6D4]"
                          : item.badge === "Breve"
                          ? "bg-[#232B3E] text-[#94A3B8]"
                          : "bg-[#2563EB]/25 text-[#60A5FA]"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
                <p className="truncate text-[11px] text-[#64748B]">
                  {item.subtitle}
                </p>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Footer Status */}
      <div className="space-y-2 border-t border-[#232B3E] p-3.5">
        <div className="flex items-center justify-between rounded-lg border border-[#10B981]/25 bg-[#10B981]/10 px-3 py-2">
          <div className="flex items-center gap-2 text-[11px] font-medium text-[#34D399]">
            <WifiOff className="h-3.5 w-3.5" />
            <span>100% Offline Local</span>
          </div>
          <span className="h-2 w-2 rounded-full bg-[#10B981]" />
        </div>
        <div className="flex items-center justify-between rounded-lg border border-[#232B3E] bg-[#090B10] px-3 py-2 text-[11px] text-[#94A3B8]">
          <div className="flex items-center gap-2">
            <Cpu className="h-3.5 w-3.5 text-[#06B6D4]" />
            <span>Motor Paralelo</span>
          </div>
          <span className="font-mono-tech text-[#F8FAFC]">
            {sysInfo?.cpuThreads ?? "—"} threads
          </span>
        </div>
      </div>
    </aside>
  );
}
