import { Cpu, Eraser, FileText, Scissors, Sparkles, Wand2 } from "lucide-react";

export function RoadmapComingSoonView() {
  const modules = [
    {
      phase: "Fase 2 • Próxima Etapa",
      title: "Remover Fundo com IA Local (BiRefNet & BEN2)",
      license: "Licença MIT • 100% Comercial",
      vram: "~2.5 – 4 GB VRAM (RTX 3060)",
      desc: "Recorte preciso de produtos, vidro, cabelo e bordas complexas rodando nativamente via ONNX Runtime (DirectML/CUDA) em Rust, sem créditos e 100% offline.",
      icon: Scissors,
    },
    {
      phase: "Fase 2 • IA ONNX",
      title: "Borracha Mágica (LaMa Inpainting)",
      license: "Apache 2.0",
      vram: "< 2 GB VRAM",
      desc: "Pinte sobre marcas, fios, sujeira ou reflexos indesejados na foto de produto e a IA preenche a textura localmente em milissegundos.",
      icon: Eraser,
    },
    {
      phase: "Fase 2 • IA ONNX",
      title: "Upscaler de Nitidez (Real-ESRGAN / 4x-UltraSharp)",
      license: "BSD-3 / MIT",
      vram: "< 2 GB VRAM (com tiling)",
      desc: "Aumenta a resolução em 2× ou 4× para salvar fotos pequenas enviadas por clientes preservando rótulos e detalhes.",
      icon: Sparkles,
    },
    {
      phase: "Fase 3 • Conversor Universal",
      title: "Documentos & PDF (DOCX ↔ PDF, PPTX → PDF)",
      license: "Open-Source Local",
      vram: "CPU Multi-core",
      desc: "Conversão offline completa de Word, PowerPoint, Excel, Markdown e PDF (merge, split, extrair imagens e PDF editável).",
      icon: FileText,
    },
    {
      phase: "Fase 4 • Estúdio Generativo",
      title: "Cenários de Produto (FLUX.2 Klein 4B + IC-Light)",
      license: "Apache 2.0",
      vram: "~6 – 8 GB VRAM",
      desc: "Criação de cenários fotográficos e padronização de iluminação via sidecar C++ leve (stable-diffusion.cpp), sem Python pesado.",
      icon: Wand2,
    },
  ];

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#F8FAFC]">
            Módulos de IA Local & Documentos
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Arquitetura preparada para rodar modelos ONNX e GGUF sob demanda na
            sua RTX 3060 12 GB com descarregamento automático de VRAM.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-xl border border-[#06B6D4]/35 bg-[#06B6D4]/10 px-3.5 py-2 text-xs font-medium text-[#06B6D4]">
          <Cpu className="h-4 w-4" />
          <span>Otimizado para RTX 3060 12 GB + 16 GB RAM</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {modules.map((mod) => {
          const Icon = mod.icon;
          return (
            <div
              key={mod.title}
              className="rounded-2xl border border-[#232B3E] bg-[#111520] p-5 transition-colors hover:border-[#2563EB]/50"
            >
              <div className="mb-3 flex items-start justify-between gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#2563EB]/15 text-[#60A5FA]">
                  <Icon className="h-5 w-5" />
                </div>
                <span className="font-mono-tech rounded-full border border-[#232B3E] bg-[#090B10] px-2.5 py-1 text-[10px] text-[#60A5FA]">
                  {mod.phase}
                </span>
              </div>
              <h3 className="text-sm font-semibold text-[#F8FAFC]">
                {mod.title}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[#94A3B8]">
                {mod.desc}
              </p>
              <div className="font-mono-tech mt-4 flex flex-wrap gap-2 text-[10px]">
                <span className="rounded-md bg-[#10B981]/10 px-2 py-1 text-[#34D399]">
                  {mod.license}
                </span>
                <span className="rounded-md bg-[#06B6D4]/10 px-2 py-1 text-[#06B6D4]">
                  {mod.vram}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
