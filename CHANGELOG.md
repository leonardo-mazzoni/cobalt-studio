# Changelog — Cobalt Studio

Todas as alterações relevantes do **Cobalt Studio** ficam documentadas aqui.
Você pode baixar a versão mais recente ou qualquer versão anterior diretamente na página de [Releases do GitHub](https://github.com/leonardo-mazzoni/cobalt-studio/releases).

---

## [v0.2.6-beta.1] — Editor Interativo de Recorte (Pincel + Varinha Inteligente) & Reformulação UI/UX
**Canal:** Beta (Pre-release preparatória para `v0.3.0`)

### Novidades — Refino Manual e Seleção Inteligente de Recorte
- **Editor Interativo de Máscara no Palco de Remoção de Fundo (`CutoutEditorCanvas`):**
  - **Pincel Restaurar (Manter)** e **Pincel Apagar (Remover):** corrija qualquer área em que a IA tenha apagado demais ou deixado restos de fundo, com sliders de **Tamanho** (`6..140px`), **Suavidade/Feather** (`0..100%`) e cursor visual proporcional.
  - **Varinha Inteligente — Selecionar Manter & Selecionar Apagar:** clique em uma peça do objeto ou em um vão de fundo e o algoritmo perceptual de crescimento de região (*flood-fill*) recupera ou apaga toda a região semelhante em 1 clique, com **Tolerância de Cor** ajustável.
  - **Produtividade de Estúdio:** Zoom (`50%..500%` + scroll do mouse), Pan (`Espaço + Arrastar` ou ferramenta Mão), **Desfazer (`Ctrl+Z`) / Refazer (`Ctrl+Y`)** (até 25 passos otimizados em memória), **Resetar para IA**, sobreposição **Ver Máscara** e alternância instantânea **Editar ↔ Comparar Antes/Depois** refletindo seus retoques.
  - **Exportação em Resolução 100% Original em Rust:** aplica sua máscara editada direto na imagem original do disco (`export_ai_refined_cutout`) com *defringe*, fundo transparente/sólido ou **Preset de Catálogo Padronizado**, escrita atômica e remoção automática de EXIF.

### Reformulação de UI/UX & Diagnóstico Imediato
- **Layout Canvas-First no Estúdio IA:** fila transformada em **Filmstrip horizontal compacta** no topo, ampliando o palco de edição para **8 de 12 colunas** e organizando o painel direito em **3 passos claros** (*1. Recortar com IA → 2. Refino & Fundo → 3. Salvar*).
- **Borracha Mágica (LaMa) em Alta Definição:** agora carrega a imagem do editor em até `1280px` (em vez de miniatura) para traços muito mais precisos.
- **Erro + Log Técnico Imediato em Todas as Abas (`ErrorLogPanel` & `BatchReportBanner`):** sempre que ocorrer um erro, o aplicativo exibe imediatamente o **motivo claro** seguido do **log técnico** com botões **Copiar Log**, **Exportar .txt** e **Abrir Histórico**.
- **Sidebar Polida:** corrigido truncamento do rótulo *Documentos* e melhor aproveitamento horizontal.

---

## [v0.2.5-beta.3] — Fase 3 (Beta): Logs Exportáveis + Correção Real DOCX ↔ PDF
**Canal:** Beta (Pre-release de testes)

### Correções e Melhorias
- **Sistema Completo de Logs Locais & Diagnóstico Exportável:**
  - Salva registros estruturados em `%LOCALAPPDATA%\CobaltStudio\logs\cobalt-studio.jsonl` com módulo exato, horário, mensagem legível e detalhes técnicos (`exit_code`, `stderr`, motor utilizado).
  - Nova tela **Segurança & Update → Logs & Diagnóstico** (também acessível pelo botão **Ver Logs** na aba Documentos & PDF) com filtros (`Todos`, `ERROR`, `WARN`, `INFO`), botão **Copiar**, **Exportar Relatório (.txt)** e **Abrir Pasta**.
- **Correção definitiva de `DOCX → PDF` (Edge Headless em processo GUI):**
  - Removido prefixo `\\?\` de caminhos Windows em subprocessos externos, adicionado `CREATE_NO_WINDOW`, `stdin/stdout/stderr` isolados e fallback automático `--headless=new` → `--headless`.
  - Novo **Extrator Rico OOXML em Rust** que embute **todas as imagens (`word/media/*`) e tabelas (`<w:tbl>`)** no HTML antes da geração do PDF, funcionando mesmo sem LibreOffice instalado.
- **Política Honesta de Alta Fidelidade para `PDF → DOCX` + Instalação Guiada do LibreOffice:**
  - Prioriza **LibreOffice Headless (`writer_pdf_import`)** e **Microsoft Word COM** (quando presentes) para preservar imagens, tabelas e layout completo em `PDF ↔ DOCX`.
  - Bloqueia a geração enganosa de `.docx` em branco sem imagens quando não há motor Office instalado, oferecendo um botão **Instalar LibreOffice (Gratuito)** direto na interface + botão **Reverificar**.

---

## [v0.2.5-beta.2] — Fase 3 (Beta) sincronizada com Hotfix `v0.2.1`
**Canal:** Beta (Pre-release de testes)

### Novidades
- **Sincronização da Hotfix `v0.2.1`:** inclui o novo **Seletor de Canal (Estável / Beta)** com verificação **Ed25519** e opção de troca de canal (permitindo inclusive retornar para o canal Estável ou avançar para a futura `v0.3.0` sem regressão).
- Mantém todos os recursos da Fase 3 (`v0.2.5-beta.1`): **Conversor Universal de Documentos/PDF** + **Ferramentas PDF Nativas em Rust** + **Borracha Mágica (LaMa ONNX)**.

---

## [v0.2.1] — Hotfix: Seletor de Canal Estável / Beta no Auto-Updater
**Canal:** Oficial (Estável) • **Tipo:** Hotfix sobre a `v0.2.0`

### Por que esta Hotfix foi lançada?
O endpoint padrão `/releases/latest/download/latest.json` do GitHub entrega apenas versões oficiais estáveis, ignorando versões **Pre-release (Beta)** como a linha `v0.2.5-beta`. Esta hotfix foi lançada sobre a `v0.2.0` (e imediatamente sincronizada na **`v0.2.5-beta.2`**) para permitir que qualquer usuário escolha direto dentro do aplicativo entre o **Canal Estável** e o **Canal Beta (Pre-release)** sem baixar instaladores manualmente.

### Novidades
- **Seletor de Canal (Estável vs. Beta / Pre-release)** na aba **Segurança & Update** com comparação SemVer (garantindo que hotfixes antigos nunca sobrescrevam betas mais novas) e validação criptográfica **Ed25519** restrita ao repositório oficial.
- **Opção "Permitir trocar de canal"** (ex.: voltar da Beta para a Estável quando desejar).
- **Atalho direto** para navegar por todas as versões no GitHub Releases.

---

## [v0.2.5-beta.1] — Fase 3 (Beta): Conversor de Documentos, Ferramentas PDF & Borracha Mágica (LaMa)
**Canal:** Beta (Pre-release de testes) • **Nota:** mantém `v0.2.0` como versão oficial no Auto-Updater até a estabilização da `v0.3.0`.

### Novidades
- **Borracha Mágica com IA Local (LaMa Inpainting ONNX — Apache 2.0):**
  - Canvas interativo de pincel (tamanho ajustável, Desfazer, Limpar) na nova sub-aba **Estúdio IA → Borracha Mágica**.
  - Apaga fios, sujeira, etiquetas, reflexos e objetos reconstruindo a textura na RTX 3060 via DirectML com recorte inteligente de contexto e borda suavizada (preservando 100% da resolução original fora da área apagada).
- **Conversor Universal de Documentos & PDF (nova aba na Sidebar):**
  - **Conversão Offline:** PDF, DOCX, PPTX, XLSX, ODT, RTF, Markdown, HTML e TXT.
  - **Motor Híbrido Inteligente:** funciona *out-of-the-box* sem instalar nada usando **Rust nativo (`lopdf` + OOXML + `pulldown-cmark`) + Windows Edge Headless** para gerar PDFs, e detecta automaticamente **LibreOffice** / **Pandoc** quando instalados para fidelidade total de layouts Office complexos.
  - **Ferramentas PDF 100% Rust Nativo:** **Juntar PDFs (Merge)**, **Dividir / Extrair Páginas (Split)** e **Imagens → PDF** (A4 centralizado ou tamanho real).
- **Drag & Drop Unificado:** arraste imagens ou documentos para a janela e o Cobalt Studio encaminha automaticamente cada arquivo para a fila correta.

---

## [v0.2.0] — Fase 2: Estúdio de IA Local (RTX / DirectML)
**Canal:** Oficial (Estável) • **Instalador Windows:** ~16,4 MB (ONNX Runtime + DirectML embutidos)

### Novidades
- **Estúdio IA Local (100% offline na GPU):** aceleração nativa via **ONNX Runtime + DirectML (DirectX 12)** com fallback automático para CPU — funciona na RTX 3060 e em GPUs NVIDIA/AMD/Intel sem precisar instalar Python, PyTorch nem CUDA.
- **Remoção de Fundo profissional (Licença MIT comercial):** suporte a **BiRefNet Lite (FP16)**, **BEN2 Base (FP16)** e **BiRefNet Full (FP16)** com detecção automática de tensores FP16/FP32.
- **Refinamento de Bordas (*Defringe*):** reduz halos coloridos nas bordas semi-transparentes + slider de firmeza/suavidade.
- **Pipeline IA + Padronizador em 1 clique:** opção *"Encadear com Padronizador"* para remover fundo com IA e já aplicar auto-crop, margem, fundo e sombra de estúdio no lote inteiro.
- **Upscaler 2× com IA (Swin2SR — Apache 2.0):** aumento de resolução 2× processado em blocos (tiling 128×128 com sobreposição suave) preservando transparência.
- **Comparador Antes / Depois interativo:** slider arrastável com fundo de inspeção (*Xadrez / Branco / Preto / Azul*).
- **Gerenciador de Modelos & VRAM:** downloads sob demanda para `%LOCALAPPDATA%\CobaltStudio\models\` (preservados entre updates) com verificação criptográfica **SHA-256** obrigatória + botão **"Liberar VRAM"**.

---

## [v0.1.0] — Fase 1: Fundação, Conversor, Padronizador e Auto-Updater
**Canal:** Oficial (Estável) • **Instalador Windows:** ~3,0 MB

### Novidades
- **Conversor de Imagens em Lote (100% Rust + Rayon):** conversão paralela multi-core para JPG, PNG, WebP, BMP, TIFF, GIF, ICO e entrada vetorial SVG (`resvg`), com redimensionamento proporcional e controle de qualidade/compressão.
- **Padronizador de Produtos:** 5 presets prontos (*Mercado Livre/Shopee*, *Shopify*, *Instagram 4:5*, *Showcase Dark*, *Favicon*) + presets customizados, preview ao vivo, auto-crop (alpha e fundo sólido), margem uniforme, fundo sólido/gradiente/transparente, sombra de estúdio e renomeação sequencial.
- **Segurança de Arquivos:** processamento 100% offline, remoção automática de metadados EXIF/GPS, escrita atômica (anti-corrupção), proteção contra sobrescrita dos originais, limites contra *decompression bombs* e validação SHA-256.
- **Auto-Updater via GitHub Releases:** atualizações assinadas com chave criptográfica Ed25519 diretamente pelo aplicativo.
