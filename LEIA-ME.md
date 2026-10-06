# Registro semanal — como publicar e instalar

## 1. Publicar no GitHub Pages (pelo navegador, no Windows)

1. Entre em github.com e crie uma conta, se ainda não tiver.
2. Clique em **New repository**. Nome sugerido: `registro`. Marque **Public** e crie.
3. Na página do repositório, clique em **uploading an existing file**.
4. Extraia o zip no seu computador e arraste **o conteúdo da pasta** para a área de upload — os arquivos soltos e as pastas `icons` e `vendor`. Não arraste a pasta de fora, senão tudo fica um nível abaixo.
5. Clique em **Commit changes**.
6. Vá em **Settings → Pages**. Em *Source*, escolha **Deploy from a branch**, branch **main**, pasta **/ (root)**. Salve.
7. Espere um ou dois minutos. O endereço aparece no topo da mesma página:
   `https://SEU-USUARIO.github.io/registro/`

O repositório precisa ser público para o GitHub Pages gratuito funcionar. Isso expõe apenas o código do app. **Seus dados, fotos e medidas nunca saem do iPhone.**

## 2. Instalar no iPhone

1. Abra o endereço no **Safari**.
2. Toque em **Compartilhar** (quadrado com seta) → **Adicionar à Tela de Início**.
3. Abra pelo ícone novo. A partir daqui, use sempre pelo ícone — é ele que guarda os dados, não o Safari.

Depois da primeira abertura o app funciona sem internet.

## 3. Regras que protegem seus dados

- **Nunca mude o endereço.** No iOS, os dados ficam presos ao endereço do site. Trocar o nome do repositório ou do usuário do GitHub faz o app abrir vazio.
- **Faça backup a cada duas semanas.** O botão fica no fim do painel e gera um .zip com tudo. Salve no iCloud Drive ou no app Arquivos. O próprio app avisa quando o backup passa de 14 dias.
- **Trocou de iPhone?** Instale o app no novo aparelho e use *Restaurar* com o último backup.

## 4. Publicar uma atualização

1. Suba os arquivos alterados no repositório, substituindo os antigos.
2. Abra `sw.js` e troque `registro-v1` por `registro-v2` (depois `v3`, e assim por diante). **Sem essa troca o iPhone continua usando a versão antiga.**
3. Na próxima vez que você abrir o app com internet, aparece o aviso *Nova versão disponível*. Toque em *Atualizar*.

## 5. Compartilhar com outras pessoas

Mande o mesmo endereço. Cada pessoa instala no próprio iPhone, preenche o próprio perfil no primeiro uso e tem os próprios dados, separados dos seus. Ninguém vê o registro de ninguém.
