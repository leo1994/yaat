# yaat

**Yet Another Agent Tool.** Um time de agentes de código em que o estado mora em pastas e cada tarefa segue o ICM à risca.

[English](README.md) · licença MIT · status: **pré-alfa** (o skate abaixo funciona; teste num repo em que você não se importe de experimentar)

O yaat roda o Claude Code oficial, uma etapa de cada vez, dentro de uma estrutura de pastas que é a arquitetura inteira: sem orquestrador guardando estado em memória, sem banco, sem conversa escondida entre agentes. Abra a pasta e você sabe exatamente em que pé está cada tarefa.

## A ideia

Em vez de um orquestrador guardando estado em memória ou num banco, **a estrutura de pastas é a arquitetura**. A base é o ICM, *Interpretable Context Methodology* ([paper](https://arxiv.org/abs/2603.16021), [icm-architect](https://github.com/RinDig/icm-architect), MIT), seguido sem adaptações:

1. **Uma pasta, um trabalho.** Cada etapa de uma tarefa é uma pasta.
2. **O `AGENTS.md` só aponta.** Ele diz onde fica cada coisa e não guarda conteúdo.
3. **O número é a ordem.** `01_plan` vem antes de `02_build`, sem outra configuração.
4. **Cada etapa tem um contrato.** Um `CONTEXT.md` diz o que ela lê (caminhos exatos), o que faz, o que escreve e como é checada.
5. **Factory vs. product.** As regras que valem sempre (`_shared/`) ficam separadas do que cada tarefa produz. Nenhuma etapa escreve em `_shared/`.
6. **Toda etapa termina num check.** Um `check.md` com `pass` ou `fail: <motivo>` na primeira linha. Nada segue antes de passar.
7. **Cada etapa carrega só o que precisa:** o contrato e os inputs dela, uns 8 mil tokens no máximo. Nunca o repo inteiro.
8. **Texto puro e um lugar só para cada fato.** Um link vale mais do que uma cópia.
9. **O estado mora no disco.** Uma pessoa abre a pasta e entende em que pé está o trabalho. O processo pode morrer e voltar sem perder nada.
10. **Trabalho novo é uma cópia de template**, nunca uma página em branco.

### O que isso significa na prática

- **Agentes não conversam.** A saída de uma etapa (`output/plan.md`) é o input que o contrato da próxima já lista. Toda "conversa" é um arquivo que uma etapa escreveu e a seguinte leu.
- **Nada volta de etapa sozinho.** Quando um check falha, a tarefa para e espera o Leo. Ele decide rodar a mesma etapa de novo ou voltar para uma anterior, sempre com o motivo da falha como input.
- **Um robô é um contrato rodando.** "Ana, a planner" é o agente que roda o contrato do `01_plan`, mais a pasta dela em `team/ana/` com o histórico e um `notes.md`. Não é um agente autônomo andando pelo repo.

## Como escala

O ICM escala em quatro eixos sem mudar de natureza:

- **O contexto por etapa não cresce com o projeto.** Cada etapa lê sempre uns 8k tokens, tenha o projeto dez arquivos ou dez mil. A escala vem de nunca carregar o que não precisa, não de comprimir um prompt gigante.
- **Cresce por recursão.** Uma pasta que fica grande ganha o seu próprio `CONTEXT.md` roteador, o mesmo padrão aplicado um nível abaixo. Vários projetos (Hasteia, Prumo…) viram um *Umbrella*: um catálogo sobre vários pipelines, com o `_shared/` comum na raiz.
- **Volume de tarefas = volume de cópias.** Cada tarefa é uma cópia do molde. Mil pastas de tarefa não pesam, porque o índice delas é gerado por script e nunca editado à mão.
- **O Leo sai dos checks mecânicos.** Etapa que estabiliza vira comando; check que nunca falha vira script. O Leo fica só nos checks que pedem julgamento.

**Onde o ICM não escala:** colaboração multi-agente em tempo real, alta concorrência com muitos usuários e ramificação automática no meio do fluxo. O yaat não tenta fazer nada disso.

**Paralelismo (depois do skate):** rodar várias tarefas ao mesmo tempo é rodar várias instâncias independentes do mesmo pipeline, cada uma na sua pasta e no seu git worktree. Dentro de cada tarefa, continua sequencial e ICM puro. Esse é o único papel do yaat além do ICM: disparar e acompanhar instâncias.

### Para onde vai

- Funcionários com papel e histórico em `team/<nome>/`.
- Várias tarefas em paralelo, uma por worktree.
- Checks mecânicos virando script, para o Leo só decidir o que pede julgamento.
- Uma interface própria (um escritório isométrico, uma sala por etapa) que só desenha o que está nas pastas.
- Projeto novo a partir de uma ideia: um parágrafo vira um workspace e as primeiras tarefas.

## Como testar

Você precisa de Node 22.18 ou mais novo, git e do [Claude Code](https://code.claude.com) instalado e logado.

```sh
git clone https://github.com/leo1994/yaat.git
cd yaat && npm link            # coloca o `yaat` no PATH; não há dependências em runtime

cd ~/seu-projeto               # qualquer repo git
yaat run "Adicionar um botão de modo escuro na tela de configurações"
```

A primeira execução cria a `.yaat/` no seu repo. Confira o `.yaat/_shared/project.md`: o `test_command` é o que o check do build roda, e as regras abaixo dele são o que toda etapa segue. O yaat trabalha numa branch própria (`yaat/<tarefa>`) e nunca faz push.

## O skate

**Uma tarefa, num repo de verdade, do pedido à mudança revisada, parando em cada check.** Só terminal, sem interface.

```sh
yaat run "<o que fazer>"     # cria a tarefa e roda até o primeiro check
yaat run --express "<...>"   # tarefa pequena e clara: só build e revisão, sem plano
yaat run                     # continua a tarefa aberta de onde parou
yaat run --from 01_plan "<recado>"
                             # o Leo manda voltar para uma etapa; a última falha e o recado vão como input
yaat status                  # cada tarefa, os checks e para onde foi o tempo, lido só das pastas
```

### Como roda

1. `yaat run "<pedido>"`, dentro do repo alvo, copia `templates/task/` para `.yaat/tasks/001-<slug>/` e grava o pedido em `request.md`.
2. Para cada etapa, em ordem, abre **uma** sessão do Claude Code (`claude -p`) que lê só o `CONTEXT.md` da etapa e os inputs que ele lista. A sessão escreve em `output/` e deixa o `check.md`.
3. Em cada check, o yaat mostra a saída e o veredito e espera a resposta no terminal:
   - `ok`: segue para a próxima etapa;
   - `fail: <motivo>`: roda a mesma etapa de novo, com o motivo como input;
   - `stop`: para, e a tarefa fica como está.
4. Se a revisão falhar, a tarefa para. Voltar para o build é sempre uma decisão do Leo (`yaat run --from 02_build`), com o `fail` da revisão como input. Nada volta sozinho.
5. Se o processo morrer no meio, `yaat run` recomeça na primeira etapa sem `pass`. Não existe outro estado além das pastas.

### Moldes, modelos e tempo

- **Moldes.** Uma tarefa é uma cópia de `.yaat/templates/<nome>/`. O `task` (padrão) tem `01_plan → 02_build → 03_review`; o `express` (`--express`) tem `01_build → 02_review`, para mudanças pequenas e claras o bastante para pular o plano. Para criar o seu, basta criar uma pasta.
- **Um modelo por etapa.** O contrato pode dizer `model: sonnet` (ou qualquer modelo que o Claude Code aceite) no frontmatter, e a etapa roda nele. Sem isso, usa o padrão do seu Claude Code. Os moldes padrão põem a revisão no `sonnet` e deixam o resto no seu padrão.
- **Para onde foi o tempo.** Cada etapa guarda um `log.md` em texto puro: quanto durou a sessão do Claude, quanto durou o check e quanto esperou por você. O `yaat status` soma tudo.

### As etapas

```
.yaat/
├─ AGENTS.md                   onde fica cada coisa; não guarda conteúdo
├─ _shared/                    regras que valem para toda tarefa (só leitura)
├─ templates/task/             o molde de toda tarefa nova
└─ tasks/001-<slug>/
   ├─ request.md               o pedido, nas palavras de quem pediu
   ├─ 01_plan/
   │  ├─ CONTEXT.md            lê o pedido e o repo, escreve o plano
   │  ├─ output/plan.md
   │  └─ check.md
   ├─ 02_build/
   │  ├─ CONTEXT.md            lê o plano, muda o código numa branch, roda os testes
   │  ├─ output/summary.md
   │  └─ check.md
   └─ 03_review/
      ├─ CONTEXT.md            lê o plano, o diff, o check do build e as capturas; não mexe nem roda nada
      ├─ output/review.md
      └─ check.md
```

O check do `01_plan` é do Leo. O do `02_build` é um script: os testes do repo passam; se não passarem, o yaat pergunta se é para `retry` (com a falha como input) ou `stop`. O do `03_review` é escrito pelo revisor e confirmado pelo Leo.

### Pronto quando

- Uma tarefa real, num repo real, rodou do pedido à revisão aprovada.
- Matar o processo no meio e rodar `yaat run` de novo continua da etapa certa.
- `yaat status` responde só lendo as pastas.

### Fora do skate

Interface, funcionários e papéis, tarefas em paralelo, worktrees, PR automático, GitHub Projects e Linear, templates de time, projeto a partir de uma ideia, medição de tokens.

### Caixa de tempo

Um fim de semana. Ao final, a pergunta é: rodou uma tarefa real do começo ao fim?

## Usando o Claude

O yaat orquestra o **Claude Code oficial, sem modificação**. Cada pessoa entra com a própria conta do Claude ou usa a própria chave de API (ou credenciais do Amazon Bedrock / Google Vertex) no próprio Claude Code. O yaat nunca pede, guarda ou repassa credenciais, e nunca faz o uso de alguém passar pela conta de outra pessoa.

O yaat é um projeto independente, sem afiliação, endosso ou patrocínio da Anthropic.

## Regras de segurança

- Toda etapa roda o Claude Code no modo `dontAsk`: o que o contrato não libera (a lista `allow:` no topo de cada `CONTEXT.md`) é recusado, nunca perguntado. O yaat nunca usa `bypassPermissions`.
- Uma etapa nunca carrega os seus servidores MCP (`--strict-mcp-config`): ela só tem as ferramentas que o contrato libera.
- Algumas coisas são recusadas em toda etapa: `git push` e escrever `check.md`, `feedback.md`, `.yaat/_shared/` ou `.yaat/templates/`.
- O plano só escreve a própria saída; a revisão não mexe no código, só escreve a revisão.
- Veja o [SECURITY.md](SECURITY.md) para reportar um problema.

## Este repo é construído com o yaat

Quando o skate funcionar, as features do próprio yaat serão feitas pelo yaat, e a pasta `.yaat/` ficará commitada aqui: cada mudança com o plano, o build, a revisão e os checks, à vista de todos.

## Contribuindo

Ideias, bugs e pull requests são bem-vindos: veja o [CONTRIBUTING.md](CONTRIBUTING.md) e o [Código de Conduta](CODE_OF_CONDUCT.md).

## Licença

[MIT](LICENSE). O yaat se apoia nas ideias do ICM; veja o [NOTICE](NOTICE).
