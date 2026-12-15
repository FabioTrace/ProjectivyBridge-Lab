# Fire Home Lab 1.0.0 RC1 para Windows

Esta branch testa o coletor Windows. A sonda Android e a interface web experimental continuam nas versões anteriores. O workflow gera artefatos de teste sem publicar Release. O pacote Windows contém o executável com o painel integrado, o SHA-256 e o [guia de coleta](GUIA.txt).

Para iniciar, selecione **RAM · Todos os apps** por cinco minutos, sem instalar a sonda. Em seguida faça uma sessão HOME separada. Abra o arquivo local **PAINEL.html** gerado ao finalizar. F7 marca uma ação para comparar a RAM antes e depois. F8 salva uma tela fora do ZIP.

## Verificação

- Execute `node test.cjs` para testar os cálculos. O Actions também renderiza uma sessão sintética no Chrome.
- O Windows executa `Test-Lab.ps1` com um ADB simulado, valida o ZIP, o painel e a captura do FireHomeBridge. O teste seguinte inicia o EXE e verifica a extração dos recursos.
- A validação física de permissões, volume de coleta, imagem, tempos e interferência do coletor ainda depende do aparelho. Veja o [protocolo](GUIA.txt).

---

## Documentação histórica da linha 0.2.x

# ProjectivyBridge Lab

Ferramentas para registrar e comparar o comportamento do Fire TV durante os testes do botão HOME. O laboratório reúne um aplicativo Windows autônomo e um APK de apoio instalado no aparelho.

O objetivo é medir o que acontece — não alterar o funcionamento do Fire TV. A coleta padrão é passiva: o Lab não troca o launcher, não intercepta a tecla HOME, não encerra processos e não muda configurações do sistema.

## Downloads

Cada pré-release disponibiliza somente dois aplicativos com a versão no nome do arquivo: **ProjectivyBridge-Lab-&lt;versão&gt;.exe** para Windows e **BridgeLabProbe-&lt;versão&gt;.apk** para Android/Fire TV.

O EXE é autônomo: já contém a sonda APK e os arquivos de referência usados na comparação. Não é necessário baixar ou extrair um pacote ZIP, executar um arquivo .ps1 ou instalar PowerShell separadamente. O ADB é baixado pelo próprio aplicativo quando necessário.

O APK separado serve para instalação manual. O botão **Instalar sonda APK** no aplicativo Windows já usa a cópia incorporada ao executável da mesma versão.

## Requisitos

- Windows 10 ou 11, 64 bits.
- Conexão com a internet para baixar os Android Platform-Tools oficiais na primeira utilização, caso o ADB ainda não esteja instalado.
- Depuração ADB ativada no Fire TV e autorização do computador na televisão.

O executável usa os componentes PowerShell 5.1 e .NET Framework 4.x do próprio Windows; não é necessário instalá-los separadamente.

## Usar no Windows

1. Baixe `ProjectivyBridge-Lab-<versão>.exe` na página de [Releases](../../releases).
2. Salve o executável em uma pasta do usuário, como Downloads, e abra-o.
3. Ative a depuração ADB no Fire TV e autorize o computador quando o aviso aparecer na televisão.
4. No aplicativo, use **Baixar ADB** caso o ADB ainda não esteja disponível; depois atualize a lista de dispositivos.
5. Conecte pelo endereço IP do Fire TV ou por USB, quando houver suporte.
6. Use **Instalar sonda APK** para instalar a sonda incorporada ao EXE. Abra a sonda no Fire TV e conceda Usage Stats; a acessibilidade é opcional.
7. Inicie uma sessão, execute um cenário de cada vez e finalize a sessão para gerar os relatórios.

Os relatórios ficam em %LOCALAPPDATA%\ProjectivyBridgeLab\Relatorios, independentemente de onde o EXE foi salvo.

## Componentes

- **Windows + ADB:** registra eventos de entrada quando o firmware permite, logcat, atividades, janelas, processos, memória e snapshots antes e depois dos testes.
- **Sonda Android:** registra amostras de memória e eventos que o próprio Android disponibiliza. Usage Stats depende de autorização. A acessibilidade é opcional.
- **Relatórios:** cruza os registros usando identificadores de sessão e marcadores de relógio. O alinhamento é aproximado; os dados brutos devem ser mantidos para conferência.

A sonda complementa o ADB. Ela não tem privilégios especiais, não recebe diretamente a tecla HOME e não lê o conteúdo das janelas.

## Cenários iniciais

Faça pelo menos três repetições de cada cenário, sem executar limpeza de memória ou outras otimizações durante a coleta de linha de base:

1. HOME uma vez, com outro aplicativo aberto.
2. HOME duas vezes em sequência rápida.
3. HOME com Projectivy já em primeiro plano.
4. HOME logo depois de acordar o aparelho.
5. HOME enquanto outro aplicativo está abrindo ou fechando.

Anote qualquer diferença observada na tela. O vídeo do comportamento, quando necessário, deve ser guardado separadamente; o Lab não grava a tela.

O roteiro completo está em [docs/PLANO-DE-TESTES.md](docs/PLANO-DE-TESTES.md).

## O que os dados permitem concluir

Os registros podem mostrar latência, transições de atividade, processos visíveis, pressão de memória e quais eventos foram ou não expostos pelo firmware. Isoladamente, eles não provam que um processo causou uma piscada, que uma rotina liberou determinada quantidade de RAM ou que o resultado será igual em outros modelos de Fire TV.

getevent pode ser bloqueado pelo firmware. Usage Stats pode omitir ou atrasar eventos. Acessibilidade registra somente metadados de eventos disponibilizados pelo sistema. Ausência de um evento no relatório não prova que a ação não ocorreu.

## Privacidade

Os registros são gravados no computador e no próprio Fire TV. O Lab transfere os arquivos da sonda pelo ADB local já autorizado; não envia telemetria para um servidor. Logs podem conter nomes de pacotes e atividades, portanto revise os arquivos antes de compartilhá-los.

## Compilações e Releases

O GitHub Actions compila o APK Android e o executável Windows, valida ambos e verifica os scripts PowerShell. Somente quando as etapas passam o GitHub publica uma pré-release com os dois aplicativos e os hashes SHA-256 registrados nas notas.

As Releases são versões de laboratório, não versões estáveis do ProjectivyBridge. A compilação automática confirma que os arquivos foram gerados e passaram pelas verificações do fluxo; o funcionamento no Fire TV ainda depende de teste no aparelho.

