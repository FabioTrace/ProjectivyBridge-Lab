# Validação e limites conhecidos

## O que já foi observado

Na versão 0.2.5, o log enviado durante o teste no Windows mostra que o Gradle concluiu `assembleDebug` com `BUILD SUCCESSFUL` e gerou o APK. A etapa seguinte do script interrompeu a execução porque exigia um arquivo de pelo menos 20.000 bytes. A checagem não examinava a estrutura do APK e produziu um falso negativo.

A versão 0.2.6 removeu esse limite arbitrário; a versão 0.2.7 mantém essa validação e acrescenta a distribuição autônoma do aplicativo Windows. O compilador Windows verifica a estrutura ZIP do APK, procura os arquivos essenciais e usa `aapt` para conferir o identificador do pacote. O GitHub Actions repete a compilação e faz verificações independentes antes de publicar os arquivos.

## Verificações automáticas

- Compilação Android com JDK 17, Gradle 8.7 e Android SDK Platform 35.
- Integridade ZIP do APK.
- Identificador `com.projectivybridge.labprobe`.
- `minSdkVersion` 23 e `targetSdkVersion` 28.
- Sintaxe dos scripts PowerShell usados no Windows.
- Geração de hash SHA-256 para os arquivos publicados.

Uma execução concluída do fluxo confirma somente essas verificações. Ela não testa o controle remoto, o launcher, o comportamento de HOME nem as permissões específicas do Fire OS.

## Ainda precisa de teste em aparelho

- Instalação e abertura do APK em Fire TV.
- Concessão de Usage Stats e funcionamento da consulta de eventos.
- Serviço em primeiro plano e continuidade da coleta no Fire OS.
- Eventos disponibilizados pela acessibilidade.
- Permissões reais de `getevent`, `logcat` e comandos `dumpsys` em cada firmware.
- Precisão do alinhamento temporal e consistência entre as duas fontes de dados.

## Limites

O APK não recebe diretamente a tecla HOME, não lê conteúdo de tela, não encerra aplicativos e não altera as configurações do aparelho. Não requer root. O ADB também não equivale a root; alguns comandos podem ser negados pelo sistema.

A amostragem de memória distingue memória disponível do sistema e PSS do próprio processo da Sonda. Ela não mede com precisão a memória recuperada por outro processo nem prova que uma limpeza teve efeito positivo.

O Fire OS pode limitar serviços em segundo plano. A notificação de primeiro plano reduz o risco de encerramento, mas não garante execução contínua em todos os modelos.
