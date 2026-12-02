# Publicar uma versão nova

Uma vez por máquina: instale a [GitHub CLI](https://cli.github.com) e faça `gh auth login`.

1. Escreva as novidades no topo do [CHANGELOG.md](../CHANGELOG.md), num título `## 0.2.0 (aaaa-mm-dd)`, e faça commit.
2. Rode:

   ```powershell
   node app/scripts/release.mjs 0.2.0
   ```

   O script põe a versão no app (`tauri.conf.json`, `Cargo.toml`), roda os testes, gera o instalador, faz o commit
   `release: v0.2.0` com a tag `v0.2.0`, envia ao GitHub e cria a release com o instalador
   `UmbraForge2-Setup-0.2.0.exe` anexado e o texto do CHANGELOG como notas.
3. Pronto: a página [Releases](https://github.com/r4bigas/umbra-forge-2/releases/latest) mostra a versão nova, e o link "Baixar a última versão" do
   README já aponta para ela.

`--dry` faz tudo localmente (instalador, commit e tag) sem enviar nem publicar.

O instalador precisa do PoB2 instalado nesta máquina (ele copia o motor de `%APPDATA%\Path of Building Community (PoE2)`).
Quando o PoB2 atualizar, uma versão nova do Umbra Forge 2 leva o motor novo para quem não tem o PoB2 instalado.
