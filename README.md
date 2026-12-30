# Cobalt Studio

Aplicativo desktop local (Windows `.exe`) desenvolvido em **Rust + Tauri v2 + React/TypeScript/Tailwind** para conversão universal de arquivos, padronização de fotos de produtos e edição com **IA local acelerada por GPU (ONNX Runtime + DirectML)** — **100% offline, leve e seguro**.

---

## Downloads e Versões (Releases)

Todas as versões ficam organizadas na página de **[Releases do GitHub](https://github.com/leonardo-mazzoni/cobalt-studio/releases)** — você pode baixar a versão oficial mais recente, testar versões Beta ou voltar para qualquer versão anterior quando precisar.

| Versão | Canal | Destaques | Download / Notas |
| :--- | :--- | :--- | :--- |
| **`v0.2.6-beta.1`** | **Beta (Pre-release Atual)** | **Editor Interativo de Recorte + Nova UI/UX:** **Pincel Restaurar/Apagar**, **Varinha Inteligente (Manter/Apagar)** com tolerância, Zoom/Pan/Undo/Redo, exportação em resolução 100% original, layout *Canvas-First* no Estúdio IA e **Erro + Log Técnico imediato** em todas as abas. | [Ver v0.2.6-beta.1](https://github.com/leonardo-mazzoni/cobalt-studio/releases/tag/v0.2.6-beta.1) |
| **`v0.2.5-beta.3`** | Beta (Anterior) | **Correções Fase 3 + Logs Exportáveis:** painel de **Logs & Diagnóstico (.txt)**, correção definitiva de `DOCX → PDF` (com imagens e tabelas embutidas), política de alta fidelidade `PDF → DOCX` + botão **Instalar LibreOffice** em 1 clique. | [Ver v0.2.5-beta.3](https://github.com/leonardo-mazzoni/cobalt-studio/releases/tag/v0.2.5-beta.3) |
| **`v0.2.5-beta.2`** | Beta (Anterior) | Fase 3 Beta sincronizada com o Seletor de Canal Estável/Beta da `v0.2.1`. | [Ver v0.2.5-beta.2](https://github.com/leonardo-mazzoni/cobalt-studio/releases/tag/v0.2.5-beta.2) |
| **`v0.2.1`** | **Estável (Recomendada — Hotfix)** | **Hotfix Auto-Updater:** adiciona seletor de canal **Estável / Beta (Pre-release)** assinado com Ed25519 + troca de canal direto na aba *Segurança & Update* sobre a base estável da Fase 2. | [Ver v0.2.1](https://github.com/leonardo-mazzoni/cobalt-studio/releases/tag/v0.2.1) |
| **`v0.2.0`** | Estável (Anterior) | **Estúdio IA Local:** Remover Fundo (*BiRefNet Lite/Full* e *BEN2*, licença MIT), Upscaler 2× (*Swin2SR*), comparador Antes/Depois, Model Manager SHA-256 e gestão de VRAM na GPU (DirectML). | [Ver v0.2.0](https://github.com/leonardo-mazzoni/cobalt-studio/releases/tag/v0.2.0) |
| **`v0.1.0`** | Estável (Inicial) | **Fundação Fase 1:** Conversor paralelo de imagens em Rust, Padronizador de Produtos com presets/sombras, limpeza EXIF/GPS, escrita atômica e Auto-Updater Ed25519. | [Ver v0.1.0](https://github.com/leonardo-mazzoni/cobalt-studio/releases/tag/v0.1.0) |

> **Como navegar e instalar qualquer versão:**
> 1. Acesse **[Releases](https://github.com/leonardo-mazzoni/cobalt-studio/releases)** para ver o histórico completo, as novidades de cada versão e a tag **Latest** (estável) ou **Pre-release** (beta de testes).
> 2. Na versão desejada, abra **Assets** e baixe o instalador `Cobalt.Studio_<versao>_x64-setup.exe`.
> 3. Quem já tem o aplicativo instalado pode atualizar automaticamente pela aba **Segurança & Update → Verificar no GitHub** (seus modelos de IA em `%LOCALAPPDATA%\CobaltStudio\models\` são preservados durante atualizações).
> 4. Consulte o histórico detalhado em [CHANGELOG.md](./CHANGELOG.md).

---

## Principais Recursos

- **100% Offline e Seguro:** nenhum arquivo do usuário sai do computador. Limpeza automática de metadados EXIF/GPS, gravação atômica (anti-corrupção), proteção contra sobrescrita dos originais, proteção contra *decompression bombs* e hash SHA-256.
- **Conversor de Imagens em Lote (Rust + Rayon):** JPG, PNG, WebP, BMP, TIFF, GIF, ICO e entrada vetorial SVG (`resvg`).
- **Padronizador de Produtos (Product Studio):** auto-crop (alpha e fundo sólido), enquadramento e margem uniforme, fundo transparente/sólido/gradiente, sombra de estúdio, presets salvos e renomeação sequencial.
- **Estúdio IA Local (ONNX Runtime DirectML / CPU):** remoção de fundo (BiRefNet / BEN2 — licença MIT), upscaling 2× (Swin2SR — Apache 2.0), comparador Antes/Depois e pipeline integrado com o Padronizador.
- **Auto-Updater Assinado (Ed25519):** atualizações verificadas criptograficamente via GitHub Releases (`latest.json`).

---

## Publicação de Versões (CI/CD GitHub Actions)

O workflow [.github/workflows/release.yml](./.github/workflows/release.yml) detecta automaticamente se a tag é **Estável** ou **Beta (Pre-release)**:
- **Release Oficial (ativa no Auto-Updater):** tags sem sufixo, ex.: `git tag v0.2.0 && git push origin v0.2.0`
- **Release Beta / Testes (marcada como Pre-release):** tags com `-beta`, `-alpha` ou `-rc`, ex.: `git tag v0.2.5-beta.1 && git push origin v0.2.5-beta.1`

## Comandos de Desenvolvimento
```bash
npm install
npm run tauri dev      # Rodar em modo desenvolvimento
npm run tauri build    # Compilar instalador .exe offline (NSIS)
```
