# Histórico de versões

## 0.2.8

- Interface Windows reconstruída com `TableLayoutPanel` responsivo (sem corte de botões ou artefatos de redimensionamento), barra de progresso da sessão, seletor de cenário do roteiro de testes, ícone vetorial GDI+ e `ComboBox` escuro.
- Sonda Android redesenhada para controle remoto D-Pad do Fire TV com leitura ao vivo de RAM/PSS, contagem de eventos e limpeza de sessões antigas.
- Captura ao vivo de foco (`focus-live.txt`), extração de logs do `ProjectivyBridge`, decodificação de `KEY_HOMEPAGE` (`172`/`0xac`) e alinhamento com `uptime_ms`.
- Nomes dos arquivos de release passam a incluir a versão (`ProjectivyBridge-Lab-<versao>.exe` e `BridgeLabProbe-<versao>.apk`).

## 0.2.7

- O aplicativo Windows passa a ser distribuído como um executável .exe autônomo x64, sem exigir extração de ZIP ou execução manual de PowerShell.
- O executável incorpora a sonda APK e os dois arquivos de referência usados na comparação de versões. Os recursos são preparados automaticamente no perfil do usuário.
- O botão Instalar sonda APK usa a cópia incorporada ao próprio executável, correspondente à mesma compilação.
- O ADB continua sendo baixado pelo próprio aplicativo, sob demanda, a partir dos Android Platform-Tools oficiais.
- Os relatórios passam a ser salvos em %LOCALAPPDATA%\ProjectivyBridgeLab\Relatorios.
- A Release passa a publicar somente dois aplicativos: ProjectivyBridge-Lab.exe e BridgeLabProbe.apk.

## 0.2.6

- Corrigida a validação final do APK no compilador Windows. A versão anterior podia rejeitar um APK válido por causa de um limite arbitrário de 20 KB, mesmo após o Gradle concluir assembleDebug com sucesso.
- A validação passou a conferir a estrutura do arquivo e o identificador do pacote com aapt.
- Incluída compilação automatizada e publicação de pré-release com o APK, o pacote Windows e hashes SHA-256.
- Mantida a coleta passiva, sem limpeza de memória ou alterações no sistema.

## 0.2.5

- Preparação automática do JDK 17, Gradle 8.7 e componentes do Android SDK.
- Correção da detecção de Java no Windows PowerShell 5.1.
- Captura de logs e preservação dos dados de sessão quando o serviço da Sonda é recriado.

## 0.2.3

- Melhorias na captura de processos e erros do ADB.
- Ajustes na leitura de eventos getevent -lt e compatibilidade de inicialização do serviço Android.

## 0.2.0

- Integração da coleta Windows + ADB com o APK de apoio Android.
- Registro JSONL, identificadores de sessão e marcadores de relógio.
