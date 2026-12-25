<div align="center">

<img src="store-assets/promo_banner.png" alt="CrunchyTV — Cliente standalone para LG webOS TV" width="100%" />

<br />

<p>
  <a href="https://webostv.developer.lge.com/"><img src="https://img.shields.io/badge/LG_webOS-25%2B-161618?style=flat-square&logo=lg&logoColor=F47521&labelColor=242428&color=F47521" alt="LG webOS 25+" /></a>
  <img src="https://img.shields.io/badge/10--Foot_UI-1920%C3%971080_%40_60fps-161618?style=flat-square&labelColor=242428&color=3A3A40" alt="10-Foot UI 1920x1080" />
  <img src="https://img.shields.io/badge/Package-Standalone_.ipk-161618?style=flat-square&labelColor=242428&color=3A3A40" alt="Standalone .ipk" />
  <img src="https://img.shields.io/badge/Player-Shaka_4.11.0_%2B_Widevine-161618?style=flat-square&labelColor=242428&color=3A3A40" alt="Shaka Player 4.11.0 + Widevine" />
  <img src="https://img.shields.io/badge/Backend-webOS_JS_Service-161618?style=flat-square&labelColor=242428&color=3A3A40" alt="webOS JS Service" />
  <a href="https://github.com/highparadox/CrunchyTV/releases/latest"><img src="https://img.shields.io/github/v/release/highparadox/CrunchyTV?label=Release&style=flat-square&labelColor=242428&color=F47521" alt="Última Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-161618?style=flat-square&labelColor=242428&color=3A3A40" alt="License: MIT" /></a>
</p>

<p>
  Cliente Crunchyroll <strong>não oficial e 100% standalone</strong> para <strong>LG webOS TV</strong>.<br />
  Interface 10-Foot UI em <code>1920&times;1080</code> com navegação espacial para controle remoto, serviço Node.js embutido no próprio <code>.ipk</code> e reprodução via Shaka Player + Widevine DRM.
</p>

<p>
  <a href="#demonstração-ao-vivo-na-tv">Demo</a> &middot;
  <a href="#capturas-de-tela">Capturas</a> &middot;
  <a href="#recursos-implementados">Recursos</a> &middot;
  <a href="#controles-do-controle-remoto">Controles</a> &middot;
  <a href="#requisitos-e-instalação">Instalação</a> &middot;
  <a href="#arquitetura-e-serviços-luna">Arquitetura</a> &middot;
  <a href="#estrutura-do-projeto">Estrutura</a> &middot;
  <a href="#licença-créditos-e-aviso-legal">Licença</a>
</p>

</div>

---

## Visão Geral

O **CrunchyTV** é um cliente independente desenvolvido para oferecer uma experiência fluida de cinema na sala em TVs **LG webOS**, sem depender de servidores externos, proxies em PC/VPS ou aplicativos auxiliares:

- **100% Standalone:** o backend Node.js é empacotado junto ao frontend no mesmo arquivo `.ipk` e comunica-se diretamente pelo barramento **Luna Service Bus**, usando o IP residencial da TV.
- **10-Foot UI Nativa (`1920×1080`):** tipografia sans-serif nativa do sistema em escala para TV, área segura (`80px × 60px` → área útil `1760×960`), curvas de mola em CSS `linear(...)` com *fallback* `cubic-bezier(...)` e animações restritas à GPU (`transform` / `opacity`) para manter **60 fps**.
- **Motor de Foco Geométrico:** navegação espacial direcional determinística com memória de foco por aba e por trilho horizontal, restauração exata ao retornar de menus/detalhes/player e feedback tátil de pressionamento.
- **Reprodução Protegida:** `<video>` nativo integrado ao **Shaka Player 4.11.0** + **Widevine DRM**, com conversão de legendas `.ass` para **WebVTT** diretamente no serviço Node.js.

---

## Demonstração ao Vivo na TV

<p align="center">
  <img src="store-assets/demo_navigation.webp" alt="Navegação ao vivo no CrunchyTV em LG webOS 25" width="100%" />
</p>

<p align="center">
  <a href="store-assets/demo_navigation.mp4"><strong>&#9654; Assistir vídeo completo em HD (MP4, 1280&times;720, 24s)</strong></a><br />
  <sub>Gravação capturada diretamente em uma <strong>LG webOS 25</strong> usando catálogo demonstrativo fictício.</sub>
</p>

---

## Capturas de Tela

<table>
  <tr>
    <td width="50%">
      <img src="store-assets/screenshot_home.png" alt="Tela Inicial com Hero e trilhos horizontais" width="100%" />
      <p align="center"><sub><strong>Início (Home)</strong> — Hero dinâmico, crossfade 600ms e trilhos horizontais 16:9 / 2:3</sub></p>
    </td>
    <td width="50%">
      <img src="store-assets/screenshot_menu.png" alt="Menu Lateral expansível com morph" width="100%" />
      <p align="center"><sub><strong>Menu Lateral (Morph)</strong> — Gatilho de perfil, expansão por mola e foco invertido</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="store-assets/screenshot_details.png" alt="Tela de Detalhes da Série com seletor de temporada" width="100%" />
      <p align="center"><sub><strong>Detalhes da Série</strong> — Scrim em 3 camadas, seletor flutuante e carrossel de episódios</sub></p>
    </td>
    <td width="50%">
      <img src="store-assets/screenshot_player.png" alt="Player em tela cheia com menu de áudio e legendas" width="100%" />
      <p align="center"><sub><strong>Player Cinema HUD</strong> — Scrubber em pílula, menu flutuante e legenda elevada</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="store-assets/screenshot_search.png" alt="Tela de Busca com grade de 6 colunas" width="100%" />
      <p align="center"><sub><strong>Busca</strong> — Teclado nativo webOS e grade uniforme de pôsteres 2:3</sub></p>
    </td>
    <td width="50%">
      <img src="store-assets/screenshot_account.png" alt="Tela de Conta em 2 colunas com Crunchylistas" width="100%" />
      <p align="center"><sub><strong>Conta &amp; Crunchylistas</strong> — Layout em 2 colunas, ajuda contextual e troca de perfil</sub></p>
    </td>
  </tr>
</table>

<p align="center">
  <sub>Todas as capturas foram obtidas diretamente na TV LG webOS 25 (<code>1920&times;1080</code>). Os títulos, descrições, avatares e ilustrações exibidos são obras originais e fictícias criadas exclusivamente para demonstração.</sub>
</p>

---

## Recursos Implementados

- **Início (Home):** Hero em largura total com proteção por gradiente na base, *debounce* de `300ms` e *crossfade* de `600ms` ao navegar pelos cards; trilhos horizontais padronizados (*Continuar assistindo* em 16:9 `410×231` e pôsteres em 2:3 `260×390`, `gap: 40px`) com ancoragem lateral e memória independente por trilho.
- **Menu Lateral Animado (Morph):** gatilho circular no canto superior esquerdo `(59, 59)` que oculta automaticamente ao rolar a página e expande sobre o conteúdo sem escurecer nem deslocar o fundo, com auto-colapso após `60s` e restauração exata do último item focado ao fechar.
- **Pilha de Navegação por Aba:** histórico independente para **Busca**, **Início**, **Minha Lista**, **Histórico** e **Conta**, preservando foco e posição de rolagem ao abrir e fechar Detalhes ou Player.
- **Detalhes da Série:** fundo full-bleed com scrim em 3 camadas, escurecimento progressivo ao rolar, ações diretas (**Assistir / Continuar** + **Minha Lista**), **Seletor de Temporada** em menu flutuante modal, carrossel horizontal de episódios com barra de progresso e trilho de títulos relacionados (**Mais como este**).
- **Player Cinema (Shaka Player + Widevine):**
  - Priorização automática de áudio **japonês (`ja-JP`)**, legenda **`pt-BR`** e resolução **1080p**.
  - HUD com *fade* linear de `300ms` e auto-hide inteligente (`5000ms` reproduzindo / `8000ms` pausado, focado ou com menu aberto), pausado automaticamente durante *scrubbing*.
  - Menus flutuantes ancorados para **Áudio e Legendas** e **Qualidade / Informações**.
  - Elevação dinâmica das legendas (`subtitlesBottomPadding`) para nunca colidir com o scrubber ou com os menus abertos.
  - Botão de **Pular Abertura / Encerramento**, card de **Próximo Episódio** e gerenciamento completo do ciclo de vida da sessão (`keepAlive`, `savePlayhead` e liberação de token ao sair).
- **Busca, Minha Lista, Histórico e Conta:**
  - Busca com teclado nativo do webOS estável e grade de 6 colunas em pôsteres 2:3.
  - Minha Lista, Histórico recente em grade 16:9 de 4 colunas e suporte completo às **Crunchylistas**.
  - Tela de Conta em 2 colunas com texto de ajuda contextual e **Seletor de Perfil** sincronizado com a conta.
- **Skeleton Loaders:** carregamento suave em GPU (`opacity`) em Home, Detalhes, Busca, Minha Lista e Histórico, com hidratação imediata do Hero ao abrir uma série a partir de um card.

---

## Controles do Controle Remoto

| Tecla | Ação |
| :--- | :--- |
| **D-pad (`↑ ↓ ← →`)** | Navegação espacial geométrica pelos menus, trilhos, grades e controles do player |
| **`OK` / `Enter`** | Confirma a ação ou abre o item focado (com feedback tátil de `80ms`) |
| **`Back` (`461`)** | Máquina de estados em 5 etapas: fecha modal/menu aberto &rarr; volta na pilha da aba &rarr; rola Home/Busca ao topo &rarr; abre Menu Lateral &rarr; destaca Início ou exibe diálogo de saída. No Player: fecha menu flutuante antes de sair e restaura o foco no episódio correto |
| **`Play / Pause`** | Sobre qualquer card de série ou episódio, inicia a reprodução diretamente |
| **Botão Azul (`406`)** | Abre ou fecha o Menu Lateral em qualquer tela fora do Player e do Login |
| **`Page Up / Down` / `CH`** | Salto rápido em trilhos horizontais e listas |
| **Player (`← / →`)** | Retrocede ou avança na barra de progresso (*scrubbing* contínuo pausa o auto-hide) |

---

## Requisitos e Instalação

### Pré-requisitos
- **Node.js `>= 20`**
- **CLI oficial webOS:** `npm install -g @webos-tools/cli`
- **TV LG webOS** com **Developer Mode** ou **Homebrew Channel / acesso SSH** configurado via `ares-setup-device`

### Opção 1 — Baixar `.ipk` pronto (Releases)

1. Baixe o arquivo `com.crunchytv.app_<versão>_all.ipk` (e opcionalmente o `SHA256SUMS.txt`) na página de **[Releases](https://github.com/highparadox/CrunchyTV/releases/latest)**.
2. Instale e inicie na TV configurada (substitua `tv` pelo alias do seu dispositivo):

```bash
# Instalar na TV
ares-install -d tv com.crunchytv.app_1.0.0_all.ipk

# Iniciar o aplicativo
ares-launch -d tv com.crunchytv.app
```

### Opção 2 — Empacotar localmente a partir do código-fonte

```bash
# 1. Instalar o CLI do webOS (devDependency)
npm ci

# 2. Validar manifestos e sintaxe JS
npm run check

# 3. Empacotar frontend e JS Service em dist/
npm run package

# 4. Instalar na TV configurada (substitua "tv" pelo alias do seu dispositivo)
ares-install -d tv dist/com.crunchytv.app_1.0.0_all.ipk

# 5. Iniciar o aplicativo na TV
ares-launch -d tv com.crunchytv.app
```

> **Observação para TVs com root (SSH/Dropbear):** caso o `ares-install` retorne `Unable to exec` após enviar o `.ipk` para `/media/developer/temp/`, conclua a instalação diretamente via barramento Luna:
>
> ```sh
> luna-send -n 1 -f luna://com.webos.appInstallService/dev/install \
>   '{"id":"com.crunchytv.app","ipkUrl":"/media/developer/temp/com.crunchytv.app_1.0.0_all.ipk","subscribe":false}'
> ```

---

## Arquitetura e Serviços Luna

O serviço local **`com.crunchytv.app.service`** roda em Node.js diretamente na TV e expõe **20 métodos** via Luna Service Bus (sem dependências npm externas):

| Domínio | Métodos |
| :--- | :--- |
| **Runtime & Sessão** | `probeRuntime`, `getSession`, `deviceCodeInit`, `deviceCodePoll`, `logout`, `listProfiles`, `switchProfile` |
| **Catálogo & Perfil** | `getHomeData`, `searchCatalog`, `getSeriesDetails`, `getSeasonEpisodes`, `toggleWatchlist`, `getProfileHubData`, `getCustomListItems` |
| **Playback & Mídia** | `startPlayback`, `savePlayhead`, `keepAlivePlayback`, `stopPlayback`, `getSubtitleVtt`, `proxyFetch` |

### Compatibilidade Verificada

| Componente | Especificação |
| :--- | :--- |
| **Plataforma** | LG webOS 25 (`webos_release: 10.3.0`) |
| **Motor de Renderização** | Chromium 120 (`1920×1080`, CSS `linear(...)` nativo) |
| **Runtime do Serviço** | Node.js `v16.20.2` &middot; OpenSSL `3.0.13` (`webos-service` do sistema) |
| **Player / DRM** | Shaka Player `4.11.0` &middot; Widevine DRM |
| **Legendas** | Conversor `.ass` &rarr; WebVTT em Node.js puro (`service/assToVtt.js`) |
| **ID do Pacote** | `com.crunchytv.app` (`requiredMemory: 250`, `disableBackHistoryAPI: true`) |

---

## Estrutura do Projeto

```text
CrunchyTV/
├── .github/
│   └── workflows/
│       ├── ci.yml                # Build e validação do .ipk em push/PR na main
│       └── release.yml           # Publicação automática do .ipk em tags v*.*.*
├── scripts/
│   ├── check.js                  # Validação de manifestos, versão e sintaxe JS
│   └── test.js                   # Suíte de testes unitários zero-dependência (Node 16+)
├── app/
│   ├── appinfo.json              # Manifesto webOS (id, versão, memória e assets)
│   ├── index.html                # AppFrame, abas, overlays e view do Player
│   ├── tokens.css                # Tokens de cor, safe area, tipografia 1080p e molas
│   ├── styles.css                # Layout 10-Foot UI, grids, scrims e animações GPU
│   ├── icon.png                  # Ícone 80×80
│   ├── largeIcon.png             # Ícone 130×130
│   ├── brandIcon.png             # Ícone 128×128
│   ├── splashBackground.png      # Tela de abertura 1920×1080
│   ├── vendor/
│   │   └── shaka-player.compiled.js
│   └── js/
│       ├── bridge.js             # Cliente Luna Service Bus
│       ├── dom.js                # Helpers DOM compartilhados (clearChildren, checkmark SVG)
│       ├── nav.js                # Motor de foco geométrico e teclas remotas
│       ├── shell.js              # TabbedPage, Menu Lateral morph e máquina de Back
│       ├── player.js             # Shaka Player, Widevine DRM, WebVTT e HUD
│       └── app.js                # Orquestração de views, cache, esqueletos e estado
├── service/
│   ├── package.json              # Manifesto do serviço webOS
│   ├── services.json             # Registro de com.crunchytv.app.service
│   ├── config.js                 # Constantes centralizadas de endpoints, headers e limites
│   ├── service.js                # Backend Node.js (auth, catálogo, perfil e playback)
│   └── assToVtt.js               # Conversor .ass -> WebVTT sem dependências externas
├── store-assets/                 # Banners, ícones, capturas 1080p e demo em vídeo/WebP
├── LICENSE                       # Licença MIT
└── package.json
```

> A pasta `dist/` é gerada localmente ao executar `ares-package app service -o dist` e é ignorada pelo Git.

---

## Licença, Créditos e Aviso Legal

### Licença
Este projeto é distribuído sob a **[Licença MIT](LICENSE)** — consulte o arquivo `LICENSE` para os termos completos.

### Aviso Legal
Este é um projeto independente e **não oficial**, sem afiliação, patrocínio, aprovação ou vínculo comercial com a **Crunchyroll, LLC** ou a **LG Electronics Inc.**. O CrunchyTV não hospeda, fornece nem distribui conteúdo audiovisual — o uso do aplicativo requer uma conta válida da Crunchyroll.

Todas as ilustrações, pôsteres, miniaturas, avatares, nomes de séries e descrições presentes nas capturas de tela e no vídeo de demonstração em `store-assets/` são **criações originais e fictícias**, utilizadas exclusivamente para fins de demonstração visual sem material protegido por direitos autorais.

### Avisos Operacionais e Limitações
- **Risco operacional de endpoints e credenciais:** por se tratar de um cliente não oficial, o funcionamento depende de endpoints e credenciais de cliente da Crunchyroll que podem ser alterados, limitados ou revogados pela plataforma sem aviso prévio.
- **Armazenamento local da sessão (`0600`):** os tokens de autenticação são salvos localmente na TV em arquivo de sessão (`session.json`) com permissão restrita `0600` (acesso exclusivo ao usuário do serviço). Ao selecionar **Conta &rarr; Sair da conta**, o *refresh token* é revogado na API e o arquivo local é removido.

### Créditos de Terceiros
- **[Shaka Player 4.11.0](https://github.com/shaka-project/shaka-player)** — Copyright 2016 Google LLC (`SPDX-License-Identifier: Apache-2.0`), empacotado localmente em `app/vendor/shaka-player.compiled.js`.
- **Closure Library** — incluída no bundle compilado do Shaka Player (`SPDX-License-Identifier: Apache-2.0`).

---

### Transparência
Este projeto — incluindo código, refinamentos de arquitetura e interface, ilustrações fictícias usadas nas capturas de demonstração e documentação — foi desenvolvido com auxílio de **Inteligência Artificial**, com direção, revisão e validação realizadas em uma TV LG webOS real.
