# ProjectivyBridge Lab

Ferramentas para registrar e comparar o comportamento do Fire TV durante os testes do botão HOME. O laboratório reúne um aplicativo Windows que trabalha com ADB e um APK de apoio instalado no aparelho.

O objetivo é medir o que acontece — não alterar o funcionamento do Fire TV. A coleta padrão é passiva: o Lab não troca o launcher, não intercepta a tecla HOME, não encerra processos e não muda configurações do sistema.

## Componentes

- **Windows + ADB:** registra eventos de entrada quando o firmware permite, logcat, atividades, janelas, processos, memória e snapshots antes e depois dos testes.
- **Sonda Android:** registra amostras de memória e eventos que o próprio Android disponibiliza. Usage Stats depende de autorização. A acessibilidade é opcional.
- **Relatórios:** cruza os registros usando identificadores de sessão e marcadores de relógio. O alinhamento é aproximado; os dados brutos devem ser mantidos para conferência.

A sonda complementa o ADB. Ela não tem privilégios especiais, não recebe diretamente a tecla HOME e não lê o conteúdo das janelas.

## Arquivos

- `ProjectivyBridge-Lab.ps1` e `Iniciar-Lab.bat`: interface e controle no Windows.
- `Sonda/`: projeto Android e compilador local do APK.
- `Referencias/`: cópias de referência do Bridge 2.8.2 e 2.9.0 usadas na comparação estática.
- `docs/`: arquitetura, limites e roteiro de testes.

## Usar no Windows

1. Baixe o pacote **ProjectivyBridge-Lab-Windows.zip** na página de [Releases](../../releases) e extraia o conteúdo para uma pasta comum.
2. Ative a depuração ADB no Fire TV e autorize o computador quando o aviso aparecer na televisão.
3. Execute `Iniciar-Lab.bat`.
4. Conecte o aparelho pelo endereço IP exibido nas configurações de rede do Fire TV.
5. Instale a sonda pelo botão correspondente na interface, ou instale o APK disponibilizado junto com o pacote da versão.
6. Inicie uma sessão, execute um cenário de cada vez e finalize a sessão para gerar os relatórios.

O ADB continua sendo a fonte principal. A sessão externa pode ser usada mesmo quando a sonda não está instalada ou alguma permissão não está disponível.

## Sonda Android

O APK compilado fica disponível na mesma Release que o pacote Windows. Para compilar localmente, execute `Sonda\Compilar-Sonda.bat`. O script prepara JDK 17, Gradle 8.7 e os componentes necessários do Android SDK no perfil do usuário, sem substituir o Java instalado no Windows.

Na primeira execução, o SDK Manager pode pedir que você leia e aceite as licenças do Android SDK. A compilação exige conexão com a internet para baixar ferramentas e dependências.

O projeto usa `minSdk 23`, `targetSdk 28` e `compileSdk 35`. O alvo de referência dos testes é Fire OS 7 / Android API 28.

## Cenários iniciais

Faça pelo menos três repetições de cada cenário, sem executar limpeza de memória ou outras otimizações durante a coleta de linha de base:

1. HOME uma vez, com outro aplicativo aberto.
2. HOME duas vezes em sequência rápida.
3. HOME com Projectivy já em primeiro plano.
4. HOME logo depois de acordar o aparelho.
5. HOME enquanto outro aplicativo está abrindo ou fechando.

Entre as repetições, espere o aparelho estabilizar. Anote qualquer diferença observada na tela. O vídeo do comportamento, quando necessário, deve ser guardado separadamente; o Lab não grava a tela.

O roteiro completo está em [docs/PLANO-DE-TESTES.md](docs/PLANO-DE-TESTES.md).

## O que os dados permitem concluir

Os registros podem mostrar latência, transições de atividade, processos visíveis, pressão de memória e quais eventos foram ou não expostos pelo firmware. Isoladamente, eles não provam que um processo causou uma piscada, que uma rotina liberou determinada quantidade de RAM ou que o resultado será igual em outros modelos de Fire TV.

`getevent` pode ser bloqueado pelo firmware. Usage Stats pode atrasar ou omitir eventos. Acessibilidade registra somente metadados de eventos disponibilizados pelo sistema. Ausência de um evento no relatório não prova que a ação não ocorreu.

## Privacidade

Os registros são gravados no computador e no próprio Fire TV. O Lab transfere os arquivos da sonda pelo ADB local já autorizado; não envia telemetria para um servidor. Logs podem conter nomes de pacotes e atividades, portanto revise os arquivos antes de compartilhá-los.

## Compilações e Releases

Cada alteração enviada à branch `main` passa pela compilação automatizada do APK. Em caso de sucesso, o GitHub publica uma pré-release com o APK, o pacote Windows e os respectivos hashes SHA-256. Compilações de Pull Request são verificadas, mas não publicadas.

As Releases são versões de laboratório, não versões estáveis do ProjectivyBridge. A compilação automática confirma que o APK foi montado e passou pelas verificações do fluxo; o funcionamento no Fire TV ainda depende de teste no aparelho.
