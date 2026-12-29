# Changelog — Cobalt Studio

Todas as alterações relevantes do **Cobalt Studio** ficam documentadas aqui.
Você pode baixar a versão mais recente ou qualquer versão anterior diretamente na página de [Releases do GitHub](https://github.com/leonardo-mazzoni/cobalt-studio/releases).

---

## [v0.2.1] — Hotfix: Seletor de Canal Estável / Beta no Auto-Updater
**Canal:** Oficial (Estável) • **Tipo:** Hotfix sobre a `v0.2.0`

### Por que esta Hotfix foi lançada?
O Auto-Updater padrão do GitHub (`/releases/latest/download/latest.json`) entrega exclusivamente versões oficiais estáveis — ignorando versões marcadas como **Pre-release (Beta)** como a linha `v0.2.5-beta`. Esta hotfix foi criada sobre a `v0.2.0` (e também sincronizada na **`v0.2.5-beta.2`** para evitar regressões) para que qualquer usuário possa escolher diretamente dentro do aplicativo se deseja permanecer no **Canal Estável** ou participar do **Canal Beta (Pre-release)** sem precisar baixar instaladores manualmente.

### Novidades
- **Seletor de Canal (Estável vs. Beta / Pre-release)** na aba **Segurança & Update**:
  - **Canal Estável (padrão):** busca apenas versões oficiais recomendadas (`Latest`).
  - **Canal Beta (Pre-release):** consulta a API de Releases do GitHub e baixa automaticamente a Pre-release mais recente mantendo a mesma verificação criptográfica **Ed25519** e restrição estrita ao repositório oficial `leonardo-mazzoni/cobalt-studio`.
- **Opção "Permitir trocar de canal":** permite alternar livremente entre Beta e Estável (incluindo retornar de uma Beta para a versão Estável oficial).
- **Atalho direto para todas as versões** no GitHub Releases dentro do app.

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
