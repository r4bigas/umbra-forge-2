# Novidades

Cada versão tem um título `## <versão> (<data>)`; o script de release usa esse trecho como texto da release no GitHub.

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
