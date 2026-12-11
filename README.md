# Umbra Forge 2

**O Path of Building do Path of Exile 2, simplificado. Feito para quem está começando.**

O Umbra Forge 2 é um app para Windows que planeja builds de Path of Exile 2. Ele roda o **motor de cálculo original do
[Path of Building Community (PoE2)](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2)**: os números de dano,
vida e defesa são os mesmos do PoB, não estimativas. A diferença está na interface: menos telas, textos em português,
explicações no lugar de siglas, e as ferramentas do dia a dia do jogo no mesmo lugar.

> **Objetivo:** tornar o PoB amigável para iniciantes (*noob friendly*) sem trocar a matemática dele.
> Quem já domina o PoB continua com tudo o que ele calcula; quem nunca abriu o PoB consegue montar e entender uma build.

**[⬇ Baixar a última versão](https://github.com/r4bigas/umbra-forge-2/releases/latest)** · [Novidades](CHANGELOG.md) · [Como funciona por dentro](app/README.md)

---

## O que ele faz

**Planejador de builds (motor do PoB2)**
- Árvore passiva com busca, caminho mais curto e "poder dos nós" (quanto cada nó acrescenta de verdade).
- Skills, itens (editor, criar do texto copiado no jogo, únicos), configuração de combate, cálculos e gráficos.
- Abre e salva na mesma pasta do PoB2: as builds funcionam nos dois apps. Importa e exporta códigos do PoB.
- Interface em **português**, em **inglês** ou em **português com os termos do jogo em inglês** (padrão).

**Ferramentas do jogo (aba "Exilado")**
- Guia da campanha com HUD por cima do jogo e cronômetro por ato.
- Checagem de preço (Ctrl+D) no site de trade oficial e no poe.ninja.
- Mapas: critérios de risco e de farm para waystones, veredito ao copiar uma waystone, busca por regex para o baú.
- Regex de vendedor, economia da liga, guias, alarmes, diário e macros de chat (F3/F5), menu rápido de regex (F6).
- Espelho das janelas do app para o OBS (para quem faz live).

## Instalar

1. Baixe o **`UmbraForge2-Setup-x.y.z.exe`** em [Releases](https://github.com/r4bigas/umbra-forge-2/releases/latest).
2. Rode o instalador. Ele instala só para o seu usuário (sem pedir administrador) e traz tudo de que o app precisa:
   o motor do PoB2, o runtime do Visual C++ e o WebView2 (este só é instalado se faltar no Windows).
3. Abra **Umbra Forge 2** pelo Menu Iniciar.

Se você já tem o Path of Building (PoE2) instalado, o Umbra Forge 2 usa o seu PoB e acompanha as atualizações dele.
Para atualizar o Umbra Forge 2, baixe o instalador novo e rode por cima: suas builds e configurações ficam.

Requisitos: Windows 10 ou 11, 64 bits.

## Segurança e regras da GGG

As funções que mexem com o jogo seguem as mesmas salvaguardas do Guia do Exilado:

- uma tecla sua = uma ação no jogo, no máximo; os atalhos só valem com o PoE2 em primeiro plano;
- o app **nunca** lê a tela nem a memória do jogo, e nunca abre o processo do jogo; do `Client.txt` só lê;
- rede só para `www.pathofexile.com` e `poe.ninja`, respeitando os limites do site, sem conta e sem cookie;
- o espelho para o OBS vem desligado e só responde neste computador (127.0.0.1), com chave secreta.

## Inspirações e créditos

O Umbra Forge 2 existe por causa destes projetos. Obrigado a todos que mantêm cada um deles.

| Projeto | O que o Umbra Forge 2 usa ou segue |
|---|---|
| [Path of Building Community (PoE2)](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) (MIT) | O motor de cálculo inteiro, rodando sem modificação. A base de tudo. |
| [Guia do Exilado](https://github.com/zahduk/guia-do-exilado) (MIT) | As ferramentas da aba "Exilado": campanha e HUD, mapas, regex, economia, guias, alarmes, macros, OBS. Créditos em [NOTICE-GDE.md](NOTICE-GDE.md). |
| [PoB Redux](https://github.com/pobredux/pob-redux) (MIT) | O visual: cores neutras em oklch, linhas finas, cor só onde tem significado, cantos pequenos. A paleta Ctrl+K e a aba Otimizar: revisão da build, otimizador de gemas e designer de raros, com a tabela de famílias de mods do PoE2 (`app/engine/mod_families.lua`). |
| [Solved Exile](https://app.solvedexile.com/) | Inspiração para o planejador: o painel que explica o item, a gema, a passiva ou o atributo clicado, o histórico da build, as joias Timeless, a comparação de builds e o resumo de defesas (maior golpe suportado, vida efetiva). Nenhum código copiado. |
| [Figtree](https://github.com/erikdkennedy/figtree) (SIL OFL 1.1) | A fonte da interface, embutida em `forge/fonts` com a licença (`OFL.txt`). |
| [Exile-UI](https://github.com/Lailloken/Exile-UI) (MIT) | Ideias do acompanhamento de atos, menus no jogo, buscas e dados de áreas e mapas, e os desenhos dos layouts das áreas (via Guia do Exilado). |
| [Exiled Exchange 2](https://github.com/kvan7/Exiled-Exchange-2) e [Awakened PoE Trade](https://github.com/SnosMe/awakened-poe-trade) | O modelo da checagem de preço (Ctrl+D) e dos limites de requisição do site de trade. |
| [poe.ninja](https://poe.ninja), [PoE2DB](https://poe2db.tw), [PoE2 Wiki](https://www.poe2wiki.net), [Craft of Exile](https://www.craftofexile.com) | Preços da liga e os links de consulta do popup de item. |
| Umbra Forge (PoE1) | A primeira versão, para Path of Exile 1, de onde vem a interface. |

Umbra Forge 2 não é afiliado nem endossado pela Grinding Gear Games. Path of Exile é marca da Grinding Gear Games.

## Para desenvolvedores

Código: Tauri 2 + Rust (`app/src-tauri`), motor Lua do PoB2 (`app/engine`), interface em JS puro (`forge/`).
Detalhes de arquitetura, testes e build em [app/README.md](app/README.md); publicação de versões em [docs/RELEASE.md](docs/RELEASE.md).

```powershell
node tools/selfcheck.mjs
```

## Licença

[MIT](LICENSE). O PoB2 incluído no instalador e os dados vindos do Guia do Exilado e do Exile-UI seguem as próprias
licenças MIT (veja `pob2/LICENSE.md` na pasta instalada e [NOTICE-GDE.md](NOTICE-GDE.md)).

---

### English

**Umbra Forge 2** is a beginner-friendly Path of Building for Path of Exile 2 (Windows). It runs Path of Building
Community (PoE2)'s own calculation engine unchanged, with a simpler interface (Portuguese or English) and the in-game
tools of Guia do Exilado: campaign HUD, price check, waystone verdicts, vendor regex, chat macros and an OBS mirror.
Download the installer from [Releases](https://github.com/r4bigas/umbra-forge-2/releases/latest). Credits above; MIT licensed. Not affiliated with
Grinding Gear Games.
