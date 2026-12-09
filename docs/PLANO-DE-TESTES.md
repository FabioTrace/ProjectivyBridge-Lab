# Roteiro de testes no Fire TV

O primeiro objetivo é obter uma linha de base. Não altere o launcher, não use limpeza de memória e não force o encerramento de aplicativos durante essa etapa.

## Preparação

- Deixe o Fire TV ligado à mesma rede do computador.
- Ative a depuração ADB e autorize o computador na televisão.
- Feche aplicativos que não serão usados, mas não force sua parada pelas configurações.
- Abra o Projectivy e confirme que ele está funcionando normalmente antes de iniciar.
- Instale a Sonda e conceda Usage Stats. Acessibilidade pode ficar desligada na primeira rodada; ela será testada separadamente.

## Cenários

Faça uma sessão por cenário e repita cada um pelo menos três vezes:

1. Abra um aplicativo comum e pressione HOME uma vez.
2. Abra o mesmo aplicativo e pressione HOME duas vezes rapidamente.
3. Deixe o Projectivy em primeiro plano e pressione HOME novamente.
4. Coloque o Fire TV em repouso, acorde-o e pressione HOME.
5. Pressione HOME enquanto outro aplicativo está abrindo ou fechando.

Entre as repetições, espere o aparelho estabilizar. Anote o que apareceu na televisão, inclusive qualquer tela intermediária ou atraso perceptível.

## Segunda rodada: permissões

Depois da linha de base, repita alguns cenários com Usage Stats concedido. Em outra sessão, habilite a acessibilidade da Sonda e repita. Não misture essas condições na mesma sessão: precisamos saber qual permissão estava ativa em cada coleta.

## O que guardar

Ao encerrar a sessão, preserve o ZIP gerado pelo Lab e o resumo. Não edite os arquivos JSONL, logcat ou getevent. Eles são a fonte para conferir qualquer interpretação posterior.

Antes de compartilhar um relatório, revise nomes de pacotes, atividades e outros dados que possam identificar aplicativos instalados.

## Como interpretar

- O relógio do computador e o uptime do Fire TV não são o mesmo relógio. Use os marcadores de sincronização registrados pelo Lab.
- Uma linha ausente em `getevent` não prova que o controle remoto não enviou o comando; o firmware pode bloquear a leitura.
- Usage Stats pode atrasar ou omitir transições.
- Acessibilidade só registra os eventos que o sistema entrega ao serviço.
- Uma redução de memória disponível não demonstra, por si só, que um aplicativo causou lentidão. Da mesma forma, memória livre não é sinônimo de desempenho melhor.

O resultado de cada sessão deve ser descrito com o que foi observado e com as limitações da coleta. Não conclua causalidade apenas pela proximidade entre dois eventos.
