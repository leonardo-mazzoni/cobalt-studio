# Cobalt Studio

Aplicativo desktop local (Windows `.exe`) desenvolvido em **Rust + Tauri v2 + React/TypeScript/Tailwind** para conversão de imagens, padronização de fotos de produtos e futuras ferramentas de IA local (Fase 2).

## Recursos da Fase 1
- **100% Offline e Seguro:** seus arquivos nunca saem do computador.
- **Conversor de Imagens em Lote (Rust + Rayon):** JPG, PNG, WebP, BMP, TIFF, GIF, ICO e entrada SVG vetorial (`resvg`), com redimensionamento proporcional e controle de qualidade/compressão.
- **Padronizador de Produtos (Product Studio):** presets salvos (Mercado Livre/Shopee, Shopify, Instagram 4:5, Showcase Dark, Favicon), auto-crop inteligente (alpha e fundo sólido), margem uniforme, fundo transparente/sólido/gradiente, sombra de estúdio e renomeação em lote (`produto-001.webp`).
- **Blindagem de Arquivos:** remoção automática de metadados EXIF/GPS, escrita atômica (anti-corrupção), proteção contra *decompression bombs* e validação SHA-256.
- **Auto-Updater via GitHub Releases:** atualizações assinadas com chave Ed25519.

## Auto-Updater via GitHub Releases
- Repositório integrado: `https://github.com/leonardo-mazzoni/cobalt-studio`
- Endpoint de atualização: `https://github.com/leonardo-mazzoni/cobalt-studio/releases/latest/download/latest.json`
- Chave privada Ed25519 (fora do Git): `%USERPROFILE%\.tauri\cobalt-studio.key`
- Secret configurado nas Actions: `TAURI_SIGNING_PRIVATE_KEY`

Para lançar uma nova atualização para todas as máquinas instaladas:
1. Atualize a versão em `package.json`, `src-tauri/tauri.conf.json` e `src-tauri/Cargo.toml`
2. Rode `git tag v0.2.0 && git push origin main --tags`
3. O GitHub Actions compila o novo `.exe`, assina com Ed25519 e publica `latest.json` automaticamente.

## Comandos de Desenvolvimento
```bash
npm install
npm run tauri dev      # Rodar em modo desenvolvimento
npm run tauri build    # Compilar instalador .exe offline (NSIS)
```
