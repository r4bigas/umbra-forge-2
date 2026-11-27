# Umbra Forge

Planejador de builds de Path of Exile 1, em pt-BR, feito sobre os dados reais do Path of Building Community.

> **App desktop com o motor completo do PoB** (skills, itens, cálculos, config, build do zero): veja [../app/README.md](../app/README.md).
> Esta pasta é a interface; no navegador ela roda em modo leve (só a árvore).

## Rodar

```bash
python -m http.server 8740
```

Abra http://localhost:8740/forge/ (precisa de HTTP: os módulos e o `tree.json` não carregam via `file://`).

## O que tem

- **Árvore passiva real** (3.29, sprites do PoB): pan com inércia, zoom no cursor, minimapa, LOD por zoom.
- **Alocação por caminho mais curto**: hover mostra o caminho (laranja), custo em pontos e os bônus dos nós intermediários; hover num nó alocado mostra em vermelho tudo que seria desconectado.
- **Maestrias** com escolha de efeito; ascendâncias com arte; desfazer/refazer (Ctrl+Z / Ctrl+Y).
- **Busca** em nomes e stats, com navegação Enter / Shift+Enter e destaque no minimapa.
- **Importar/Exportar código PoB** (zlib + base64, nativo do navegador). A aba Build mostra os números calculados pelo próprio PoB (PlayerStat), gemas e itens.
- **Link compartilhável** da árvore no `#b=` da URL; estado salvo no navegador.
- **Liga 3.30**: 20 builds do meta com filtro de impacto (abrem na árvore), benchmark das corridas pré-liga e pilares do patch.

Atalhos: `/` busca · `+`/`-` zoom · `0` árvore inteira · `C` classe · `A` ascendância · `Esc` fecha.

## Dados

`python tools/build_tree_data.py [3_29]` regenera `assets/tree/` a partir de `%APPDATA%\Path of Building Community\TreeData`.
`node tools/selfcheck.mjs` valida caminho, órfãos, atributos e regras de ascendância.

Os números do painel lateral são estimativa só da árvore (sem equipamento); DPS/EHP vêm do PoB ao importar.
