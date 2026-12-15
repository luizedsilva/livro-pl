# Programação Lógica com Prolog — livro (Quarto)

Livro em Quarto Book a partir dos slides `Material/Programação Lógica/Programacao Logica.tex`, com exemplos Prolog executáveis na própria página (SWI-Prolog em WebAssembly).

## Comandos

```bash
quarto preview          # pré-visualização com recarga automática
quarto render --to html # gera o site em _book/
quarto render --to pdf  # gera o PDF (17 × 24 cm)
```

### Amazon KDP

```bash
quarto render --profile kdp --to pdf                          # miolo 6,69" × 9,61", sem capa → _kdp/impresso/
quarto render --profile kdp --to epub --output-dir _kdp/ebook # e-book Kindle → _kdp/ebook/
quarto render --profile kdp --to docx --output-dir _kdp/docx # alternativa em Word → _kdp/docx/
cd capa-livro-prolog && python3 gerar.py kdp                  # capa completa com lombada para o nº de páginas do miolo
```

A capa sai em `capa-livro-prolog/exportacao/kdp-capa-completa.pdf`. Se o pré-visualizador do KDP pedir outra largura de capa, gere-a com essa medida: `python3 gerar.py kdp largura=14.213`. A lombada é calculada para papel branco com miolo em preto e branco. Gere a capa de novo sempre que o número de páginas mudar.

O conversor do Kindle recusa MathML: no EPUB do KDP as fórmulas inline saem como texto e as fórmulas em destaque viram imagens PNG (`kdp-math.lua`, que precisa do `pdflatex`).

## Estrutura

| Parte | Capítulo | Base nos slides |
|---|---|---|
| — | Prefácio (`index.qmd`) e Dedicatória (`chapters/dedicatoria.qmd`) | — |
| I. Fundamentos de Lógica | 1. Introdução à Programação Lógica | Programação Lógica (início) |
| | 2. Lógica Proposicional | Lógica, Lógica Proposicional |
| | 3. Lógica de Predicados e Cláusulas | Lógica de cláusulas, Horn |
| | 4. Resolução e Prova por Refutação | Prova por refutação (+ unificação, SLD) |
| II. A Linguagem Prolog | 5. Fatos, Regras e Consultas — **escrito como modelo** | Prolog (família, avô, antecessor) |
| | 6. Termos e Unificação | Objetos Prolog |
| | 7. Recursão e Listas | Listas em Prolog |
| | 8. Aritmética, Comparação e Depuração | Aritmética e Relacionais, Depuração |
| | 9. Controle da Execução | Corte, findall/forall/between/maplist, call |
| | 10. Programação Procedural e Base Dinâmica | Programação Procedural, Fatos dinâmicos |
| | 11. Estudo de Caso: N Rainhas | O problema das Oito Rainhas |
| III. Estruturas de Dados e Algoritmos | 12. Pilhas, Filas, Árvores e Grafos | Estruturas de dados |
| | 13. Ordenação | Ordenação |
| IV. Inteligência Artificial | 14. Busca em Espaço de Estados | Introdução, não determinístico, largura, profundidade |
| | 15. Busca Heurística | Busca Heurística |
| | 16. Busca Competitiva e Jogos | Busca Competitiva |
| | 17. Sistemas Especialistas | Sistemas Especialistas |
| | 18. Gramáticas e PLN (DCG) | Processamento de Linguagens Naturais |
| Apêndices | A. O Ambiente SWI-Prolog; B. Referência Rápida | — |

Conteúdo novo em relação aos slides: unificação e resolução SLD (cap. 4), negação por falha e `bagof`/`setof` (cap. 9), entrada e saída (cap. 10), restrições com `clpfd` (cap. 11, opcional), listas de diferença (cap. 12), mergesort (cap. 13) e DCG (cap. 18).

Cada esqueleto de capítulo traz objetivos, seções com comentários `<!-- A escrever: ... -->`, a origem nos slides, os exemplos interativos sugeridos e a seção de exercícios.

## Slides das aulas

A pasta `slides/` é um projeto Quarto à parte, com um deck Reveal.js por capítulo, no visual da capa (azul, creme e dourado). Os blocos `.executavel` funcionam nos slides como no livro, pelo mesmo filtro `prolog.lua`.

```bash
cd slides
quarto preview 07-listas-recursao.qmd   # um deck, com recarga automática
quarto render                           # todos os decks e o índice → slides/_site/
```

`slides/index.qmd` é a página de entrada, com a lista dos 18 decks.

- Tema: `slides/tema.scss`. Configuração comum: `slides/_quarto.yml`.
- Abertura de seção: `# Título {.secao background-color="#1d2b3d"}`.
- Classes de apoio: `.destaque`, `.alerta`, `.pequeno` e `.nota-livro` (remissão ao livro, no rodapé do slide).
- Em `|` dentro de código numa tabela, use `<code>[X &#124; Y]</code>`.
- Programas longos rolam dentro do próprio bloco, sem diminuir a letra. Quando a resposta é um desenho (`chess`, `graphviz`), o código encolhe para dar lugar a ele. Slides que ainda podem crescer demais ao executar levam `{.scrollable}` no título.
- Os blocos `.executavel` são os mesmos do capítulo, com os mesmos `programa` e `consulta`, na mesma ordem. Se mudar um exemplo no livro, mude também no deck.
- Na apresentação: `F` tela cheia, `S` notas do apresentador, `E` modo de impressão (PDF pelo navegador), `M` menu.

Há um deck para cada um dos 18 capítulos, feito a partir do texto do livro. O deck do capítulo 7 serviu de modelo.

## Blocos executáveis

````markdown
```{.prolog .executavel programa="familia" consulta="avo(X, bruno)"}
pai(joao, joaquim).
avo(X, Z) :- pai(X, Y), pai(Y, Z).
```
````

- `.executavel` torna o bloco interativo; sem essa classe, é só código.
- `programa="nome"` (opcional): blocos com o mesmo nome se acumulam ao longo da página.
- `consulta="..."` (opcional): consulta já preenchida (sem `?-` e sem ponto final).
- No PDF/EPUB/DOCX o bloco aparece como código comum, seguido da consulta sugerida.

O leitor pode **Executar**, pedir a **Próxima ;** solução ou **Todas**, **Editar** e **Restaurar** o código e abrir o programa no **SWISH**. Laços infinitos param no limite de 20 milhões de inferências. Erros de sintaxe indicam a linha dentro do bloco.

Arquivos: `prolog.lua` (filtro), `prolog/livro-prolog.js` e `prolog/livro-prolog.css`. O motor (`swipl-wasm` 8.3.1, SWI-Prolog 10.1, cerca de 6 MB) vem do CDN jsDelivr, configurado em `prolog-engine` no `_quarto.yml`. Para não depender do CDN, copie `swipl-bundle.js` para `prolog/swipl/` e aponte `prolog-engine` para lá.

Limitação: leitura do teclado (`read/1`) não é interativa nos blocos; os exemplos devem usar dados fixos no programa.

## Outros recursos

- Figuras dos slides: `Material/Programação Lógica/Figuras` (formato `.eps`; converter para PNG ou SVG ao usar).
- Programas: pasta `Progs`. Exercícios: pasta `Exercícios`.
- `styles.css`, `abnt.csl` e `include-in-header.tex` vêm do livro de Teoria de Linguagens. O selo `cc-by-nc-sa.png` é o oficial da Creative Commons.

## Licença

Este livro está licenciado sob a [Creative Commons Atribuição-NãoComercial-CompartilhaIgual 4.0 Internacional (CC BY-NC-SA 4.0)](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.pt-br). O uso comercial por terceiros, incluindo a venda do livro, não é permitido sem autorização do autor. Veja o arquivo [LICENSE](LICENSE).
