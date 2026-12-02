# Umbra Forge 2 (desktop, Path of Exile 2)

App desktop (Tauri 2 + Rust) que roda o **motor de cálculo original do Path of Building Community (PoE2)**,
com a interface do Umbra Forge por cima. Os números são do próprio PoB2 (0.23.1), não estimativas.
O Umbra Forge original (PoE1) continua em `D:\Path of noob\Umbra Forge\` e não é tocado por este projeto.

## Como funciona

- `src-tauri/src/engine.rs`: inicia o motor Lua do PoB2 numa thread própria, usando o `lua51.dll` (LuaJIT)
  do PoB2 instalado. Fala com a UI por um comando Tauri, `pob(method, args)`, com JSON.
- `engine/headless.lua`: substitui a SimpleGraphic (janela, desenho, input) por stubs, para os
  `Modules/` e `Classes/` do PoB2 rodarem sem modificação.
- `engine/api.lua`: a ponte. Inclui:
  - build nova, abrir e salvar na pasta de builds do próprio PoB2 (`Documents\Path of Building (PoE2)\Builds`), com subpastas,
    ordenação (recentes, nome, classe, nível), filtro, renomear, copiar, mover e excluir; importar e exportar código;
  - árvore: alocação, classe, ascendência, conjuntos de armas, nível, tooltip de nó com o ganho real, e o "poder dos nós" do PoB
    (heat map + lista dos melhores nós por ponto);
  - skills, itens (editor de itens do PoB, trader), conjuntos de árvore/itens/skills/config, Config, Calcs (com o detalhamento
    de cada valor), notas, desfazer/refazer, janela "Opções", Timeless/Party/Comparar quando o PoB2 os tem;
  - aba Mapas (`forge/js/maps.js`, `api.map_*`): cola o texto de uma waystone e o PoB2 aplica os mods que conhece;
  - Cálculos tem a opção "Gráficos" (`api.charts`).
- A UI é `../forge/`. No navegador comum ela funciona sem o motor, com estimativa só da árvore.
- Grupo de abas "Exilado" (`forge/js/gde/`, dados em `assets/gde/`): ferramentas portadas do Guia do Exilado (MIT); créditos e licenças em `../NOTICE-GDE.md`. Rede só por `api.http_get` (poe.ninja, www.pathofexile.com, web.poecdn.com).
- A árvore da UI (`assets/tree`) é gerada da TreeData do PoB2 com `tools/build_tree_data.py --poe2 <versão>`.
- Idioma (botão de globo no cabeçalho): `en`, `pt` e `pt-en` (padrão: interface em português, termos do jogo em inglês),
  em `forge/js/i18n.js` e `forge/js/i18n/{pt,en,terms}.js`. Os textos do motor do PoB2 ficam em inglês em todos os modos.

### Integração com o jogo (`src-tauri/src/native/`, botão de engrenagem no cabeçalho)

Porta a camada nativa do Guia do Exilado (MIT), com as mesmas regras (`docs/SEGURANCA.md` e `POLITICAS_GGG.md` do GdE):

- `log.rs`: acha o `Client.txt` / `LatestClient.txt` do PoE2 só olhando o disco (Steam, GGG, Epic) e o segue por polling
  (área, nível, morte, login). Só leitura. `UMBRA_CLIENT_LOG=<arquivo>` troca a busca (testes).
- `win.rs`: foco do PoE2 por `GetForegroundWindow` + classe/título da janela (o processo do jogo nunca é aberto) e as teclas
  com as salvaguardas do GdE (scancode, soltura atrasada e de trás para frente, soltura de segurança, sem repetição).
- `app.rs`: comando `native`, eventos `native:*`, laço de foco (tolerância de 700 ms), atalhos globais registrados **só com o
  PoE2 em primeiro plano** e só os que alguma função declarou usar (`hotkeys_use`), e as janelas de overlay
  (`forge/overlay.html#<tipo>`: transparentes, sem borda, sempre no topo, sem foco, clique atravessando exceto nos próprios
  botões, posição salva em `native.json` na pasta de dados do app).
- Ponte JS: `forge/js/native.js`. No servidor de desenvolvimento (`examples/serve.rs`) o mesmo leitor do Client.txt roda e a
  página recebe os eventos por `GET /native/poll`; atalhos, overlays e teclas só existem no app.
- Testes: `cargo test --lib` (parser, tail, busca de pastas, config, atalhos).
- Aba Campanha (`forge/js/gde/campaign*.js`, HUD em `forge/js/overlay/hud.js`): o guia do GdE avança pelo Client.txt,
  cronômetro por ato (pausa fora do jogo, AFK pela inatividade do Windows, hideout e login; CSV em `exports/` na pasta de
  dados do app) e HUD sobre o jogo. Segurar ESC no jogo abre o app por cima (um toque rápido vai para o jogo); ESC no app
  volta para o jogo. Check: `node tools/gde_campaign_check.mjs` (repete uma sessão de jogo no GuideEngine).
- Checagem de preço (Ctrl+D fecha sozinho, Ctrl+Alt+D fixa; ligada em Integração com o jogo): uma tecla = um Ctrl+Alt+C no item e
  uma busca. Janela `forge/js/overlay/price.js` (filtros, editor de qualidade e de runas, estimativa, câmbio com poe.ninja,
  prévia do anúncio), lógica em `forge/js/gde/{item-parser,price-core}.js`, rede em `src-tauri/src/native/trade.rs` (só
  www.pathofexile.com e poe.ninja, limites `X-Rate-Limit-*`/`Retry-After` por família, cache, dados do site em disco por 12 h).
  Check: `node tools/gde_price_check.mjs`. As overlays nunca ficam com o foco, salvo a de preço enquanto se digita nela.
- Cliente do jogo em português (`forge/js/gde/{client-lang,item-lang}.js`): o item copiado num cliente em português é
  traduzido para inglês antes da leitura (popup, waystone, preço), ligando o texto de cada modificador ao id do site de trade.
  Para isso o app lê só as listas de dados de `br.pathofexile.com` (o site oficial da GGG em português; nenhuma busca vai
  para lá). As buscas de Regex e Mapas saem no idioma do cliente (seletor "Cliente do jogo"; sem escolha, o idioma do
  primeiro item copiado). Check: `node tools/gde_lang_check.mjs`.
- Menus e popups no jogo (`src-tauri/src/native/popups.rs`, overlays `forge/js/overlay/{macros,regex,item}.js`):
  menu de macros (F3, lista em Ferramentas → Chat macros, `gde.macros.v1`), F5 hideout (uma escolha = uma mensagem:
  Enter, Ctrl+V, Enter, e a área de transferência volta), menu rápido de regex (F6, favoritas da aba Regex; Ctrl+F e
  Ctrl+V opcionais), popup do item ao copiar um item no jogo (omnikey CapsLock ou Ctrl+C: Wiki, PoE2DB, modificadores,
  Craft of Exile; waystone: veredito pelos critérios da aba Mapas). Com um menu aberto, 1–9 (e setas/Enter no de regex)
  são teclas do menu. Opções em "Popups e menus no jogo".
- Alarme e notas fixadas por cima do jogo (`forge/js/overlay/{alarm,note}.js`, estado em `forge/js/gde/tools.js`).
- Atlas da aba Mapas com as suas passadas (tempo, mortes, filtro por nível de área), do Client.txt
  (`forge/js/gde/map-tracker.js`, `gde.maptracker.v1`). Check: `node tools/gde_popups_check.mjs`.
- Espelho para o OBS (`src-tauri/src/native/obs.rs`, página `forge/obs.html`, seção "Transmissão (OBS)"): desligado por
  padrão, só em 127.0.0.1 (confere o Host), chave secreta para os dados, só leitura. O OBS carrega as próprias páginas das
  overlays e recebe os mesmos dados (nenhuma imagem). Espelha HUD, item, macros, regex, alarme e notas; a janela de preço e
  o app aberto com ESC não vão para a live (o replay rrweb do GdE não foi portado). `?only=hud` dá uma fonte só do HUD.
  Teste sem o jogo: `cargo run --example obs_demo` e abra `http://127.0.0.1:47632/?key=demo-key-0123456789`.

### Rede

Os downloads do PoB2 (`launch:DownloadPage`) passam pelo host Rust (`__host_http`, ureq), só por ação do usuário
(importar conta ou URL, ligas do trade), com User-Agent genérico e sem dados do usuário na URL. Com `UMBRA_OFFLINE`
definido (o `api_sweep` define) nenhum download sai da máquina.

O `engine.rs` roda como subscript **apenas** o texto exato do `LaunchServer.lua` da instalação (servidor de retorno do
login OAuth, portas 49082-49084). Todo outro subscript é recusado, então estas funções de rede do PoB2 **não funcionam**
(e o app nunca grava na instalação do PoB2):

- atualizador do PoB (checagem e aplicação de updates);
- "Share" da aba Importar/Exportar (upload do código para um site);
- importar árvore por link `poeurl`;
- PoB Archives ("Similar builds").

O login OAuth (aba Conta) funciona; o token fica nas configurações do app, separado do PoB. Importar personagem exige o login
(o PoE2 não tem perfil público). Importar build por código ou URL (pobb.in, poe.ninja, Maxroll, poe2db.tw, Pastebin, Rentry) funciona.

### Fora do Umbra Forge 2 (existiam no PoE1)

- importar por nome de conta (o PoE2 não tem perfil público);
- tatuagens (o PoB2 não tem);
- itens Viscera;
- aba Atlas (o PoB não tem Atlas tree; a árvore do Atlas está adiada);
- aba "meta" (meta da liga 3.30 do PoE1).

### Limites conhecidos

- **Mapas**: o `Data/ModMap.lua` do PoB2 0.23.1 contém mods de mapa do PoE1. A maioria das linhas de waystone do PoE2
  aparece como "Parcial" (o PoB não as conhece), e o veredito de perigo diz isso em vez de dar "tranquilo". As curses de mapa
  não foram portadas. O "Gerar regex" usa só tokens dos mods que o PoB conhece.
- **Ícones** (`assets/icons/index.json`, de `python tools/build_icons.py --poe2`): poe.ninja PoE2 (CDN da GGG) primeiro;
  gemas de skill, bases e únicos não listados vêm do export RePoE PoE2 (caminho da arte), servidos por `cdn.poe2db.tw`.
  Cobertura contra o PoB2: 959/961 gemas, 433/433 únicos, 1755/1768 bases (faltam Energy Blade, Golden *, Shrine Sceptre,
  Keyblade, Timeless Jewel). As imagens vêm da internet; offline o UI mostra a moldura vazia.
- Pathing da UI não aplica a regra de caminho entre conjuntos de armas; o link de compartilhar não leva weapon sets.

## Pré-requisitos

- PoB2 instalado em `%APPDATA%\Path of Building Community (PoE2)` (`POB_DIR` aponta para outro lugar).
  Quando o PoB2 se atualiza, o app usa a versão nova.
- Rust (MSVC) e Visual Studio Build Tools. Na primeira vez, gere a lib de importação do LuaJIT:

```bash
app\src-tauri\lua\gen-lib.cmd
```

## Rodar

Desktop em modo dev (a UI é servida em http://localhost:8740 por `python -m http.server 8740` na raiz do projeto):

```bash
cd app && npx @tauri-apps/cli@2 dev
```

Modo navegador com o motor (para depurar a UI em qualquer browser), em http://localhost:8741/forge/:

```bash
cd app/src-tauri && cargo run --example serve
```

Teste headless da API: `cargo run --example spike -- build.xml skills items calcs`.
Testes: `cargo run --example api_sweep|refcheck|boot|override_check` (em `app/src-tauri`) e `node tools/selfcheck.mjs`.

## Build release e portátil

```bash
cd app && npx @tauri-apps/cli@2 build
```

Sem a CLI: `node app/scripts/stage.mjs` e, em `app/src-tauri`, `cargo build --release --features tauri/custom-protocol`.

O `beforeBuildCommand` roda `scripts/stage.mjs`, que regenera `app/dist` (UI + `assets/{tree,web,icons}`) e, só se
`engine/overrides/VERSION` existir, copia `engine/overrides` para `app/overrides`. O exe fica em
`src-tauri/target/release/umbra-forge-2.exe` (o bundler NSIS é opcional; o exe sai mesmo se ele falhar).

Pasta portátil `D:\Path of noob\Umbra Forge 2\`:

- `umbra-forge-2.exe` (de `src-tauri/target/release/`);
- `lua51.dll` (o do PoB2, copiado para `target/release/` pelo `build.rs`) **em tempo de build**. Se o PoB2 trouxer um LuaJIT novo, refaça o build (ou copie o `lua51.dll` da instalação do PoB2 para ao lado do exe);
- `vcruntime140.dll`, `vcruntime140_1.dll`, `msvcp140*.dll`, `concrt140.dll` (do PoB2): o `lua51.dll` precisa do runtime
  do Visual C++ para o exe abrir; ao lado do exe dispensam o VC++ Redistributable;
- `overrides\` ao lado do exe, **só** se `app/overrides` existir (é onde o `default_overrides_dir` procura: `<pasta do exe>/overrides`).
  O `stage.mjs` apaga `app/overrides` quando não há `VERSION`, então uma pasta velha não vai junto.

## Instalador (Windows, NSIS)

```bash
node app/scripts/installer.mjs
```

Gera `app/src-tauri/target/release/bundle/nsis/Umbra Forge 2_<versão>_x64-setup.exe` (~330 MB), com tudo o que o app
precisa numa máquina limpa:

- o app, o `lua51.dll` do PoB2 e o runtime do Visual C++ ao lado do exe (sem instalar o VC++ Redistributable);
- `pob2\`: cópia do Path of Building Community (PoE2) (MIT, com `LICENSE.md`), sem a arte da árvore passiva (~350 MB de
  texturas que o motor headless não usa) e sem os executáveis do PoB. O motor só a usa quando o PoB2 não está instalado em
  `%APPDATA%\Path of Building Community (PoE2)` (`engine.rs` `default_pob_dir`); com o PoB2 instalado, segue as atualizações dele;
- o instalador offline do WebView2 (roda só se o WebView2 faltar).

Instala por usuário (`%LOCALAPPDATA%\Umbra Forge 2`, sem admin), com atalho no Menu Iniciar e desinstalador. Os dados do
usuário (configurações, `native.json`) ficam na pasta de dados do app e os builds na pasta do PoB2 em Documentos; a
desinstalação não os apaga. `app/scripts/stage-installer.mjs` monta `app/bundle/` (ignorado pelo git) a partir do PoB2
desta máquina (`POB_DIR` troca a origem); `src-tauri/tauri.installer.json` é a config do bundle por cima da `tauri.conf.json`.
Na primeira vez a CLI do Tauri baixa o NSIS e o instalador offline do WebView2. Silencioso: `setup.exe /S` (`/D=<pasta>`).

## Dia de patch (o PoE2 atualiza antes do PoB2)

Os overrides colocam dados novos no lugar dos do PoB2 sem gravar nada na instalação (detalhes em `engine/overrides/README.md`).

1. **Árvore nova**: `python tools/build_tree_data.py --poe2 <versão, ex. 0_6>`. Ele lê primeiro
   `app/engine/overrides/TreeData/<versão>/` e depois a instalação do PoB2.
2. **PoB2 atrasado**: coloque os arquivos do branch de desenvolvimento do PoB2 no GitHub em `app/engine/overrides/`, espelhando os
   caminhos do PoB (`Data/...`, `TreeData/...`), mais um arquivo `VERSION` com uma versão **maior** que a do PoB2 instalado
   (ex. `0.24.0`). Refaça o stage e o build (ou copie a pasta `overrides\` ao lado do exe portátil). `UMBRA_OVERRIDES=<pasta>`
   aponta o motor para outro lugar.
3. **Quando o PoB2 lançar essa versão**: apague os arquivos de `engine/overrides/` (menos o `README.md`) e o `VERSION`,
   refaça o build e remova `overrides\` do portátil. Com a instalação já na versão, os overrides são ignorados mesmo se esquecidos.
