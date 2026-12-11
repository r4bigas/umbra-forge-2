# Novidades

Cada versão tem um título `## <versão> (<data>)`; o script de release usa esse trecho como texto da release no GitHub.

## 0.9.0 (2026-12-11)

Path of Exile 2 1.0: motor e árvore do Path of Building 2 0.25, mais as novidades do Guia do Exilado até a 0.8.5.

- Planejador: árvore passiva da 1.0 com as 10 classes (Duelista e Sombra de volta) e as ascendências novas, como
  Abyssal Lich, Smith of Kitava e Disciple of Varashta. Cálculos do Path of Building 2 0.25.
- Itens: terceiro conjunto de armas (III), que aparece quando a build ganha um conjunto adicional.
- Skills: cada grupo escolhe em quais conjuntos de armas funciona (Conjunto I, II e III), como no Path of Building 2
  0.25. Skills dadas por uma arma ficam presas ao conjunto dessa arma.
- Ferramentas → Craft: todas as bases do jogo (armas de uma e duas mãos, botas, luvas, elmos, aljavas, focos, broquéis
  e joias), escolhidas por categoria. Regras da 1.0: o Fracturing Orb não conta nem fratura modificadores profanados, o
  Flux troca uma resistência só, joias aceitam 2 prefixos e 2 sufixos, e bases como Dusk Ring ou Twisted Amulet mudam
  o limite de prefixos e sufixos. O botão "+" na lista de modificadores coloca um modificador direto no item.
- Consulta de preço: os escudos da 1.0 (Tower Shields, Crest Shields, Targes) são reconhecidos. O mesmo atributo em
  dois mods (por exemplo vida no prefixo e num mod fraturado) vira um filtro só, com a soma. Reconhece mais itens:
  textos com "reduced"/"less", "an additional Arrow", números fixos ("per 10 Strength"), "Grants Skill" (agora um mod
  de skill, que não vem marcado nos únicos), mods de relíquias e gemas brutas com o nível no nome. Com o jogo em
  português, "1 flecha adicional" e o nome de itens mágicos também são entendidos.
- Integração com o jogo: com o jogo em português (e outros idiomas), o app acompanha o nível e as mortes. Uma mensagem
  de chat que copia o texto do jogo não conta mais como subida de nível, morte ou troca de área. Depois da tela de
  seleção de personagem, um colega de grupo que sobe de nível não toma o lugar do seu personagem.
- Guias: novo guia "Divines no começo da liga" (ChibaTTV) e guias de endgame e farm atualizados para a 1.0
  (Forgemaster's Bench, pontos do Atlas, Expedition).
- Campanha: dados de missões e bônus atualizados. Cada área mostra a recompensa da mecânica da liga, no guia e no HUD.
  O guia termina sozinho ao chegar no endgame, pula opcionais quando você segue direto pela rota e retoma no lugar
  certo quando uma etapa deixa de existir. O cronômetro conta as mortes da run e recomeça quando você recria o
  personagem com o mesmo nome. Desempenho: mortes da run e "Copiar resumo", um texto pronto para colar no Discord.
- Regex: escudos da 1.0 (Tower, Crest e Targes) no vendedor; Bestas e Talismãs não pegam mais os escudos novos. Em
  Bases de itens, "Todos os equipamentos" deixa marcar mods de qualquer equipamento.
- Filtro de itens: cada tier tem um painel "Aparência" para mudar as cores do texto, da borda e do fundo (com
  opacidade), o tamanho da letra, o feixe de luz, o ícone do minimapa e o som (sons 1 a 16 do jogo, volume baixo,
  médio ou alto). Copiar e colar a aparência entre tiers e "Restaurar" para voltar ao visual do filtro. Um aviso mostra
  quando outra regra vale antes do tier (por exemplo na campanha), com "Usar o mesmo som". O rigor e o estilo do
  NeverSink aparecem ao lado do filtro escolhido.
- Nova aba Minha build: siga a build aberta no planejador por etapas. Cada conjunto de skills, árvore e itens com o
  mesmo nome vira uma etapa, e o nível no nome ("lvl 63", "Act 2", "59+") diz quando ela começa (dá para digitar ou
  pular etapas). A etapa atual vem do nível do personagem no Client.txt. Alt+B mostra a etapa por cima do jogo (gemas,
  o que entra e sai, itens e pontos da árvore), e ao subir de nível para uma etapa nova aparece um aviso curto no jogo.
- Nova ferramenta Busca ao vivo: acompanhe até 3 buscas do site de trade ao vivo (cole o link, inclusive os do Path of
  Building, ou use "Acompanhar ao vivo" na consulta de preço com um preço máximo). Os anúncios novos aparecem num card
  por cima do jogo com um som curto; F8 abre a lista das buscas. Cada busca fica 30 minutos ao vivo e um clique renova.
  Precisa estar logado no site de trade. Nada é comprado sem o seu clique.
- Consulta de preço e Busca ao vivo: botão "Ir ao hideout" do vendedor (o mesmo botão do site), um clique por anúncio.
- Builds prontas: nova build Shadow Assassin para a 1.0 (Zahduk), com guia de leveling e endgame, e o criador ChibaTTV.

## 0.8.0 (2026-12-07)

Traz os recursos novos do Guia do Exilado 0.8.0 (só o espelho para o OBS fica para depois).

- Ferramentas → Filtro de itens: ajuste o filtro online que o jogo baixou (NeverSink / FilterBlade) sem sair do jogo.
  Mostre ou esconda tiers, arraste itens para outro tier (ou use o botão direito ou a busca), adicione e tire itens,
  desfaça cada mudança. "Aplicar no jogo" salva uma cópia chamada UmbraForge (o filtro original não muda) e manda um
  `/itemfilter` no chat; "Buscar atualização" pede ao jogo a versão nova do filtro. As mudanças continuam valendo
  quando o filtro atualiza. Novo guia "Filtro de itens" explica o passo a passo.
- Ferramentas → Buscar upgrade: mais filtros (pesos dos mods, nível máximo ou o nível da build, encaixes, runas,
  unção, corrompido / espelhado, mods obrigatórios ou proibidos) e busca a partir de um link do trade colado.
- Ferramentas → Unções e Runas (com preço do poe.ninja). Alt+R abre as Runas por cima do jogo e Shift+Space traz o app
  para a frente do jogo.
- F7 (segurando): preço de cada item da aba aberta do baú, por cima do jogo. Ajustes em Configurações.
- Alt+L: layout da área atual por cima do jogo (também na aba Campanha).
- Alt+T: a árvore passiva da build por cima do jogo.
- A consulta de item mostra as gemas da build que cabem nele.
- Campanha: o HUD pode ser uma barra horizontal (Campanha → Formato).
- Integração com o jogo: acha o Client.txt do cliente próprio da GGG instalado em qualquer pasta (por exemplo E:\poe2),
  e não só na Steam ou nas pastas padrão.

## 0.7.0 (2026-12-07)

Traz do Guia do Exilado 0.8.0 os guias, os dados e as correções. Os recursos novos dele (abas Filtro e Upgrader,
overlays novos) ficam para uma próxima versão.

- Guias: 9 guias novos ou que ainda não estavam no app: primeiros passos no Endgame; defesas e resistências;
  equipamentos da campanha; Regex; e os farms de Abyss, Breach, Delirium, Expedition e Boss rush / Lineages. Mostram
  quem fez cada guia, têm texto em português e em inglês (segue o idioma do app) e trazem buscas prontas com botão
  Copiar. Os botões "Montar busca" levam à aba Regex (Tablets) ou à aba Mapas.
- Campanha: o nível do personagem fica salvo entre sessões e aparece no HUD e na aba Campanha logo ao abrir o app,
  até o jogo mostrar o nível de novo.
- Campanha: dados novos do Guia do Exilado (os itens de missão de cada bônus) e mais nomes em português.
- Consulta de preço de item Normal: acha anúncios de novo. A base sai do nome (sem "Superior"/"Exceptional"),
  defesa e dano começam em 0 (o preço é o da base) e o subtítulo não repete o nome.

## 0.6.1 (2026-12-06)

- Itens: botões I / II no painel Equipamento trocam o conjunto de armas, com quantas armas cada um tem. As armas do
  conjunto II de uma build importada agora aparecem, e a lista de slots mostra sempre os dois conjuntos.
- Consulta de preço: janela e texto maiores (125%). Novo ajuste em Configurações → Preço → Tamanho (100% a 160%).

## 0.6.0 (2026-12-06)

- Atualização pelo próprio app: uma vez por dia (dá para desligar em Configurações) ele vê se há versão nova no GitHub
  e mostra um aviso com as novidades. Um clique baixa o instalador, confere a assinatura SHA-256 e instala. Também em
  Ctrl+K → "Verificar atualizações". Quem está na 0.5.0 instala esta versão à mão uma última vez.
- Consulta de preço de raros: quando nenhum anúncio é igual ao item, "Estimar por itens parecidos" procura itens
  semelhantes (até 3 buscas por clique) e dá uma faixa de valor. Mantém sempre os mods que mais pesam no preço de cada
  tipo de item (níveis de habilidade, espírito, velocidade de movimento nas botas, dano físico nas armas etc.) e
  descarta anúncios repetidos, velhos ou com preço fora da realidade.
- Itens: equipamento organizado como no inventário do jogo.
- Calcs: as gemas do grupo calculado aparecem com sua arte.
- Árvore: as joias aparecem desenhadas nos seus encaixes.
- Loadouts: renomear e apagar um loadout inteiro; seletor de loadout sobre a árvore.
- Notas: botões de cor como no PoB (inserem o código de cor onde está o cursor) e prévia colorida; as cores ficam
  salvas na build.
- Telas largas: as páginas usam o espaço todo em vez de uma faixa no meio.

## 0.5.0 (2026-12-06)

Visual e ideias do PoB Redux (MIT).

- Visual novo, mais limpo, com seis temas (escuro, claro, Wraeclast, Abismo, Breach, Ritual) no menu do topo.
- Ctrl+K abre uma busca única: abas, ferramentas, ações, temas, idioma e notáveis/keystones da árvore.
- Nova aba Otimizar no Planejador:
  - Revisão da build: lista o que está errado (resistências sem limite, pontos sobrando, suportes faltando, espírito
    sem uso etc.), do mais grave ao menos, com atalho para onde corrigir.
  - Melhores nós por ponto: ordena os nós pelo ganho por ponto e aloca o caminho com um clique.
  - Otimizador de gemas de suporte: para cada suporte da habilidade principal, mostra as 5 trocas que mais aumentam
    dano ou vida efetiva. Ctrl+Z desfaz.
  - Designer de raros: monta, para cada espaço escolhido, o raro ideal na base do item (foco equilibrado, defesa ou
    dano), mostra o ganho e o que procurar no jogo, e equipa com um clique.
- Calcs: números principais no topo (DPS, acerto, vida efetiva, maior golpe que aguenta, recursos) e seções agrupadas
  em Ataque, Defesa e Atributos; seções vazias começam fechadas.
- Abas do Planejador em janela própria (botão no topo ou Ctrl+K): Habilidades, Itens, Calcs, Otimizar, Configuração,
  Notas, Grupo e Comparar. Editar numa janela atualiza as outras.
- Correções: o primeiro Ctrl+Z em Itens depois de abrir uma build não esvazia mais as joias; Calcs atualiza ao mudar o
  nível do personagem.

## 0.4.0 (2026-12-05)

Sincronizado com o Guia do Exilado 0.7.0.

- Comparador PoB2: aperte Ctrl+Shift+C sobre um item no jogo para ver se ele melhora a build aberta no Planejador. Mostra
  o veredito, uma nota de 0 a 100, dano, vida efetiva, resistências e avisos (perda de limite de resistência, falta de
  atributos). Funciona também em Ferramentas → Comparador PoB2, colando o item. Botões Build, Mapa e Chefe mudam o
  inimigo só para a comparação. Veredito do ExileLens.
- Buscar upgrade (Ferramentas): escolha um espaço da build e o app procura no site de trade itens à venda que melhoram a
  build, testando cada um no PoB. Ordene por ganho, custo-benefício, preço, dano ou vida efetiva; abra o anúncio, copie a
  mensagem ou mande o item para o comparador. A busca espera os limites do site.
- Conta do site de trade (Configurações → Checagem de preço): opcional. Entre no site oficial numa janela do app; o app
  não vê sua senha e guarda a sessão criptografada neste Windows. Logado, o Buscar upgrade usa o peso de cada mod e
  acha itens melhores. "Sair" apaga a sessão.
- Campanha: os interlúdios saíram, a campanha termina no Ato 4 e as corridas salvas foram convertidas. O cronômetro
  passa de ato um de cada vez e o seu nível confirma a troca de ato.
- Mapas → Trade: monte a busca de waystones (tier, raridade, mods) e abra direto no site de trade.
- Regex: bastões voltam a ser encontrados; salvar uma regex com o mesmo nome atualiza a anterior; apagar pede um segundo
  clique; regex longa demais avisa em vez de copiar cortada.
- Checagem de preço: mods locais de armas e armaduras (velocidade de ataque, defesas) buscam a versão certa no site.
- Economia: favoritos sem preço aparecem como "sem preço"; valores muito pequenos mostram 2 dígitos.

## 0.3.2 (2026-12-04)

- HUD da campanha com ímã na parte de baixo da tela: solte-o perto da borda inferior e ele gruda ali. Quando o passo
  muda de tamanho, ele cresce para cima e não sai da tela. Arraste para longe para soltar.

## 0.3.1 (2026-12-03)

- Builds prontas: botão "Importar no planejador" em cada build. Ele abre a importação com os guias do criador; copie o
  código do PoB no guia, cole e a build abre na árvore.
- Builds prontas: "Sugerir build" e "Sugerir correção" abrem uma issue no GitHub do Umbra Forge 2.

## 0.3.0 (2026-12-03)

Novidades grandes do Guia do Exilado 0.6.6.

- Simulador de craft (BETA) em Ferramentas → Craft: bases de todas as classes, orbes, essências, omens, runas e núcleos
  de alma, com ícones e preços do poe.ninja (só no app).
- Aba "Builds prontas": builds de criadores com busca, filtros por classe, ascendência, objetivo e idioma, e favoritas.
- Central de ajuda (botão "?"): primeiros passos, atalhos que você configurou e links para relatar erros ou sugerir
  ideias no GitHub.
- Campanha → Recompensas refeita: totais, busca, filtro por ato e por status, detalhes de cada bônus e "ir para o
  passo". O passo mostra os bônus permanentes dele, e o HUD também.
- Checagem de preço refeita como no Guia 0.6.6.
- Cliente do jogo em português: itens e buscas funcionam.
- Regex para tábuas, relíquias e bases de item.

## 0.2.0 (2026-12-02)

Sincronizado com o Guia do Exilado 0.6.6 (o motor do PoB2 continua na 0.23.1, a mais nova).

- Campanha em inglês: no modo inglês, os passos, notas e bônus do guia aparecem em inglês.
- Campanha: o último passo pode ser concluído, e o cronômetro começa uma corrida nova ao trocar de personagem.
- Guia da campanha corrigido (Azak Bog no passo de Matlan Waterways).
- Detecção do jogo mais tolerante: reconhece o PoE2 pela classe e pelo título da janela, só pelo título ou só pela
  classe, e aceita um trecho de título definido em Integração com o jogo → Janela do jogo. Navegadores e PoE1 não contam.
- Checagem de preço: itens Twice Corrupted, Sanctified e Foil Unique; melhoria de corrupção conta como enchant; mods com
  bônus de qualidade aparecem com o valor do jogo; Legado do Mago sem o intervalo de cores; liga salva que acabou volta
  para a automática.
- Popup de item: o botão Modificadores funciona para tábuas, relíquias e joias.
- Padrões de modificadores de waystone atualizados.

## 0.1.0 (2026-12-01)

Primeira versão pública.

- Planejador de builds com o motor do Path of Building Community (PoE2): árvore, skills, itens, configuração, cálculos,
  gráficos, conjuntos e loadouts; abre e salva na pasta de builds do PoB2.
- Interface em português, inglês ou português com termos do jogo em inglês.
- Aba "Exilado" com as ferramentas do Guia do Exilado: campanha e HUD, checagem de preço (Ctrl+D), mapas e veredito de
  waystone, regex de vendedor e menu rápido (F6), economia, guias, alarmes, diário, trocas, macros de chat (F3/F5) e
  espelho para o OBS.
- Instalador para Windows com tudo incluído (motor do PoB2, runtime do Visual C++, WebView2).
- Correções: criar grupo de skills, conjuntos novos que apareciam duplicados, pasta de builds criada ao salvar, pasta
  Documentos redirecionada (OneDrive), mensagem clara quando o motor do PoB2 não inicia.
