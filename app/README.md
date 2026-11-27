# Umbra Forge (desktop)

App desktop (Tauri 2 + Rust) que roda o **motor de cálculo original do Path of Building Community**,
com a interface do Umbra Forge por cima. Os números são do próprio PoB, não estimativas.

## Como funciona

- `src-tauri/src/engine.rs`: inicia o motor Lua do PoB numa thread própria, usando o `lua51.dll` (LuaJIT)
  do PoB instalado. Fala com a UI por um comando Tauri, `pob(method, args)`, com JSON.
- `engine/headless.lua`: substitui a SimpleGraphic (janela, desenho, input) por stubs, para os
  `Modules/` e `Classes/` do PoB rodarem sem modificação.
- `engine/api.lua`: a ponte. Inclui:
  - build nova, abrir e salvar na mesma pasta `Documents\Path of Building\Builds` do PoB, com subpastas, ordenação (recentes, nome,
    classe, nível), filtro, renomear, copiar, mover e excluir; importar e exportar código;
  - árvore: alocação, classe, ascendência, maestrias, nível, tooltip de nó com o ganho real, e o "poder dos nós" do PoB
    (heat map vermelho/azul + lista dos melhores nós por ponto, calculados em fatias pelo `PowerBuilder`);
  - tatuagens: botão direito num nó de atributo, notável de +30 atributo ou keystone abre o popup de tatuagem do PoB;
    nós tatuados ganham um anel e o tooltip mostra a tatuagem;
  - raio das joias na árvore com a arte de anel do PoB (Timeless com a arte de cada facção, Thread of Hope com o anel duplo,
    Impossible Escape no keystone) e os raios coloridos ao passar o mouse num socket;
  - skills: grupos, gemas, slot, skill principal com parte, estágios, minas, minion, skill do minion e biblioteca de spectres (sidebar e Calcs, independentes como no PoB);
  - itens: slots (incluindo os do Wickerman da 3.30), colar texto, base de únicos, raros e Viscera do PoB, tooltip com a comparação do PoB;
  - editor de itens do PoB: criar da base, prefixos e sufixos com tier e rolagem, influência, qualidade, catalisador,
    soquetes, cluster jewels, encantamento, unção, corrupção, implícitos e mods do bench. Os controles e popups do
    próprio PoB são serializados de forma genérica (`editor_state` / `editor_set` / `editor_tip`), então as regras são as dele;
  - conjuntos de árvore, itens, skills e config (novo, copiar, renomear, excluir, trocar) e loadouts do PoB;
  - Custom Modifiers da Config: grupos de mods em texto livre, linha a linha validados pelo parser do PoB, e o Mod Browser do PoB;
  - Config (as mesmas opções e visibilidade do PoB), Calcs (as mesmas seções do PoB, com o detalhamento de cada valor ao passar o mouse:
    fontes dos mods e fórmulas, desenhados pelo próprio `CalcBreakdownControl`) e notas.
  - busca de Timeless Jewel do PoB (botão na barra da árvore): seeds, pesos, joia no build e URL do trade copiada;
  - desfazer/refazer (Ctrl+Z / Ctrl+Y e botões) seguem a aba aberta: árvore com o histórico do planner; Itens, Skills e Config com
    o histórico do próprio PoB (até 100 passos por aba);
  - janela "Opções" do PoB (barra de cima): separadores de número, cores, tema do heatmap de nós, qualidade padrão de gema e
    afixo, pasta de builds etc. O padrão da pasta é a do PoB desktop (`Documents\Path of Building\Builds`);
  - conversão de árvore de versão antiga: aviso na árvore e os popups do PoB ("Convert", "Copy + Convert", converter todas);
  - Trader do PoB (botão Trade nos Itens): "Find best" gera a busca ponderada no trade do PoE2 (`pathofexile.com/trade2/search/poe2/<liga>`) por slot, respeitando o limite de
    requisições da GGG; "Comprar similar" no editor de item copia a URL do trade;
  - login OAuth do PoB (aba Conta, "Entrar com a conta Path of Exile"): usa o cadastro do PoB na GGG (client_id=pob); o servidor de
    retorno do PoB2 (`LaunchServer.lua`, portas 49082-49084) roda como subscript no host. O `engine.rs` só aceita o texto exato
    desse arquivo da instalação; qualquer outro subscript (atualizador, upload do "Share") é recusado;
    o atualizador do PoB continua desativado. O token fica nas configurações do app, separado do PoB;
  - aba Conta (Import/Export do PoB2): importar personagem (só com login OAuth: o PoE2 não tem perfil público), importar build por
    código ou URL (pobb.in, poe.ninja, Maxroll, poe2db.tw, Pastebin, Rentry), gerar código. O "Share" (encurtar em site) fica desativado;
  - abas Party (buffs de colegas + "Copiar código de suporte") e Comparar (resumo, árvore sobreposta, skills, itens, cálculos, config e power report).
    São as próprias abas do PoB: `headless.lua` captura o que o `Draw` delas desenha (texto e retângulos) e a UI reposiciona
    isso com os controles vivos (`api.surface`);
- Ícones de gemas e itens: arte oficial do CDN da GGG, por nome, em `assets/icons/index.json`
  (gerado por `python tools/build_icons.py <liga>` a partir da API pública do poe.ninja). Nomes que faltam (bases de frasco)
  ficam com moldura vazia.
- Aba Mapas (`forge/js/maps.js`, `api.map_mods/map_eval/map_rank`): cola o texto de um mapa e o PoB aplica os mods
  que conhece (`Data/ModMap.lua` + curses de mapa) na build; o nível de perigo vem da perda de Effective Hit Pool,
  maior hit e DPS, mais regras para reflect, sem regeneração e sem leech. "Gerar regex" classifica todos os mods e
  monta buscas de stash por tolerância (tokens únicos entre os mods conhecidos pelo PoB).
- Cálculos tem a opção "Gráficos" (`api.charts`): maior hit por tipo, resistências vs. máximo, mitigação e dano por tipo.
- A UI é `../forge/`. No navegador comum ela funciona sem o motor, com estimativa só da árvore.
- Overrides de dia de patch (dados novos antes do PoB): ver `engine/overrides/README.md`. O `engine.rs` lê a pasta, o `headless.lua` serve os arquivos no lugar dos do PoB enquanto `VERSION` for maior que a versão instalada, sem gravar nada na instalação.
  A UI da árvore (`assets/tree`) é gerada da TreeData do PoB com `build_tree_data.py 3_30`. Os nós "Blightcore" (proxy de um jewel novo)
  ficam ocultos até o PoB implementar a mecânica.
- Aba Atlas (só na UI, o PoB não tem Atlas tree): `--atlas data.json` converte o export oficial
  (github.com/grindinggear/atlastree-export) para `assets/atlas/`. O plano fica no navegador e é trocado pelo link oficial
  `pathofexile.com/fullscreen-atlas-skill-tree/<código>`.

Rede: os downloads do PoB (`launch:DownloadPage`) passam pelo host Rust (`__host_http`, ureq); o callback roda no frame seguinte,
como no PoB. Com `UMBRA_OFFLINE` definido (o `api_sweep` define) nenhum download sai da máquina. Só acontecem por ação do usuário
(importar conta ou URL, compartilhar, ligas do trade), com User-Agent genérico.

O PoB precisa estar instalado em `%APPDATA%\Path of Building Community`; se estiver em outro lugar, defina `POB_DIR`.
Quando o PoB se atualiza, o app passa a usar a versão nova.

## Rodar

Requer Rust (MSVC) e o Visual Studio Build Tools. Na primeira vez, gere a lib de importação do LuaJIT:

```bash
app\src-tauri\lua\gen-lib.cmd
```

Desktop em modo dev (a UI é servida por `python -m http.server 8740` na raiz do projeto):

```bash
cd app && npx @tauri-apps/cli@2 dev
```

Executável release (`src-tauri/target/release/umbra-forge-2.exe`; o `lua51.dll` vai junto na mesma pasta):

```bash
cd app && npx @tauri-apps/cli@2 build
```

Modo navegador com o motor (para depurar a UI em qualquer browser), em http://localhost:8741/forge/:

```bash
cd app/src-tauri && cargo run --example serve
```

Teste headless da API: `cargo run --example spike -- build.xml skills items calcs`.

## Ainda não portado do PoB

- "Similar builds" (PoB Archives): o próprio PoB 2.67 deixa a lista desligada e o pobarchives.com não responde.

