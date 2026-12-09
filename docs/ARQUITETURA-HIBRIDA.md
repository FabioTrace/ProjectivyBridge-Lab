# Arquitetura da coleta

## Responsabilidades

| Parte | O que registra | Limites |
|---|---|---|
| Windows + ADB | eventos de entrada quando permitidos, logcat, atividades, janelas, processos, memória e snapshots | comandos do usuário `shell` podem ser bloqueados pelo firmware |
| APK Sonda | memória disponível, PSS do próprio processo, Usage Stats autorizado e metadados de eventos de acessibilidade | não recebe diretamente HOME, não lê o conteúdo das janelas e não controla outros aplicativos |
| Laboratório Windows | junta os registros e gera relatórios por sessão | os relógios são alinhados por aproximação; correlação não prova causalidade |

## Identificação das sessões

O Windows cria um identificador para cada sessão e passa esse valor ao serviço Android. O mesmo identificador aparece nos registros das duas fontes. O Lab também grava marcadores de relógio do computador e do uptime do Fire TV para permitir o alinhamento posterior.

A correspondência de relógios é aproximada. Ela ajuda a organizar a sequência dos eventos, mas não deve ser tratada como medição de precisão de laboratório.

## Dados registrados pela Sonda

- início e encerramento do serviço;
- amostras de memória do sistema e PSS da própria Sonda;
- eventos fornecidos por Usage Stats;
- metadados dos eventos que o serviço de acessibilidade receber;
- erros e indisponibilidade das fontes.

## Decisões de segurança

- A coleta padrão não altera o sistema e não encerra processos.
- O serviço de acessibilidade não solicita captura de conteúdo das janelas nem filtragem de teclas.
- A Sonda não grava tela, áudio ou texto digitado.
- A comunicação entre Windows e Fire TV usa o ADB que o usuário autorizou.
- Não há envio de telemetria para servidores externos.

O serviço Android é exportado para que o iniciador ADB possa acioná-lo por componente explícito. Ele não oferece Binder e só inicia ou encerra a coleta local. O identificador de sessão é validado antes de ser usado.
