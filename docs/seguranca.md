# Segurança: guia do dono

O que está protegido, o que só você pode fazer nos painéis e o que fazer se algo der errado.
Nenhum passo deste guia foi executado por ferramenta; os comandos de VPS são para você rodar.

## 1. Esconder o código não é segurança

- Tudo que o navegador baixa pode ser lido por qualquer pessoa, com ou sem repositório público. O
  site sai compactado, sem comentários e sem *source maps*, e isso só atrapalha a leitura.
- A proteção real é o servidor recusar o que não pode, e os segredos ficarem fora do código.
- Deixar o repositório privado ajuda de um jeito limitado: tira de vista os documentos internos
  (provedor, pastas, lista de fragilidades) e as próximas mudanças. **O que já foi público deve ser
  tratado como conhecido para sempre**: clones e caches continuam existindo.
- A varredura do histórico (todas as branches, 2026-12-22) não achou senha, chave nem token real; os
  `postgresql://` antigos são exemplos. Ela procura padrões conhecidos, então não é garantia
  absoluta. Se algum segredo já foi colado em chat, print ou issue, troque-o.

## 2. Deixar o repositório privado, passo a passo

O repositório é um **fork no GitHub** de `genius0412/dsim`. O GitHub não deixa mudar a visibilidade
de um fork, e commits enviados a um fork podem ser acessados pela rede de forks inteira. Primeiro é
preciso sair dessa rede.

**Antes**

1. Escolha um horário sem torneio e avise quem programa.
2. Faça uma cópia completa: `git clone --mirror https://github.com/robotechftc-dotcom/OTCSim.git`.
3. Anote os **nomes** dos secrets em Settings → Secrets and variables → Actions e tenha os valores
   em um gerenciador de senhas (o GitHub não os mostra de novo).
4. Issues, pull requests, estrelas e wiki **são perdidos** ao sair da rede. Copie o que importar.

**Sair da rede de forks** (permanente)

5. Repositório → **Settings** → General → fim da página, **Danger Zone** → **Leave fork network**.
6. Leia os avisos, digite o nome do repositório e confirme.

**Tornar privado**

7. Settings → General → Danger Zone → **Change visibility** → **Make private** → confirme.
8. Confira se os secrets do Actions continuam lá; recadastre os que faltarem.

**Consertar o que para de funcionar**

9. **VPS:** o `git fetch` do deploy passa a pedir login. Na VPS, crie uma chave só para isso com
   `ssh-keygen -t ed25519 -f ~/.ssh/otcsim_deploy -N ""`. No GitHub: Settings → **Deploy keys** →
   Add deploy key → cole o arquivo `.pub` → **não** marque "Allow write access". Depois, na VPS:

   ```bash
   cd <pasta do projeto>
   git remote set-url origin git@github.com:robotechftc-dotcom/OTCSim.git
   git config core.sshCommand "ssh -i ~/.ssh/otcsim_deploy -o IdentitiesOnly=yes"
   git fetch origin main      # confira a impressão digital do GitHub antes de responder "yes"
   ```

10. **Vercel:** Project → Settings → **Git**. Se aparecer desconectado, conecte de novo e dê ao app
    da Vercel acesso ao repositório. Confirme antes se o seu plano aceita repositório privado da
    conta ou organização dona dele.
11. **Convidados de LAN:** o tutorial de `git clone` na tela de LAN para de funcionar para quem não
    tem acesso.
12. **Actions:** repositório privado gasta a cota de minutos do plano. Proteção de branch e *secret
    scanning* também podem depender do plano.
13. Teste: Actions → "Deploy do servidor de jogo (VPS)" → **Run workflow**, e um deploy na Vercel.

**Licença** (não é parecer jurídico)

- O código é do DSIM, de Dohun Kim, sob PolyForm Noncommercial 1.0.0. `LICENSE`, `NOTICE` e os
  créditos na tela **ficam**, com o repositório público ou privado. Quem receber uma cópia recebe
  também a licença e as linhas "Required Notice".
- Não achamos na licença obrigação de manter o fork público. Confirme com o autor, por escrito,
  estes pontos: cobrar inscrição, anúncios, patrocínio e uso por organização podem contar como uso
  comercial, e isso exige licença à parte.

## 3. O que tirar do repositório público

Nada foi movido ou apagado. Sugestão: levar para um repositório privado separado (`otc-interno`).
Apagar aqui não limpa o histórico.

| arquivo | o que entrega |
|---|---|
| `docs/revisao/02-infraestrutura.md`, `03-seguranca.md`, `06-plano.md` | endereço do servidor, provedor, lista de fragilidades ainda abertas |
| `docs/OTC-pacote-revisao.zip` | as mesmas informações (nunca foi enviado; agora está no `.gitignore`) |
| `HANDOFF.md` | pasta e nome do contêiner na VPS, forma de deploy, falhas pendentes |
| `docs/handoff-archive.md` | ids de contas de administradores do DSIM original |
| `docs/deploy.md` | pasta da VPS, contêiner, comandos administrativos |
| `docs/capacity.md`, `docs/launch-load-test.md` | com quanta carga o servidor para |
| `docs/otc.md` | seção "Limites conhecidos" |

`CLAUDE.md` aponta para `HANDOFF.md`, `docs/deploy.md` e `docs/capacity.md`: ao mover, ajuste os
links e rode `npm run docaudit`.

## 4. Lista do dono

**Hoje**

- [ ] Verificação em duas etapas, com aplicativo ou chave física (não SMS), em: e-mail principal,
      GitHub, Vercel, Neon, provedor da VPS e registro do domínio. O e-mail vem primeiro, porque
      ele redefine a senha dos outros.
- [ ] Códigos de recuperação guardados fora do computador.
- [ ] Remover pessoas e apps que não precisam mais de acesso em cada painel.
- [ ] Trocar o deploy por senha por chave (seção 5) e cadastrar `VPS_KNOWN_HOSTS`.

**Esta semana**

- [ ] Trocar as chaves: senha do banco no Neon (`DATABASE_URL`), `ADMIN_SECRET`, senha da VPS. Troque
      no painel, atualize o contêiner, confirme `/health` e só então desative a antiga.
- [ ] GitHub → Settings → **Rules → Rulesets**: na `main`, exigir pull request, bloquear *force
      push* e exclusão.
- [ ] GitHub → Settings → **Advanced Security**: ligar Dependabot alerts, Dependabot security
      updates, secret scanning, push protection e private vulnerability reporting.
- [ ] GitHub → Settings → Actions → General: permissão padrão do `GITHUB_TOKEN` somente leitura.
- [ ] Neon: conferir por quantos dias dá para voltar o banco no tempo e **testar uma restauração**
      em uma branch.
- [ ] Neon Auth: conferir os domínios confiáveis e se `localhost` está desligado em produção.

**A cada três meses:** rever acessos, `npm audit --omit=dev`, atualizar a VPS, testar restauração.

## 5. VPS (comandos NÃO executados)

Mantenha uma segunda sessão SSH aberta até confirmar que a nova entrada funciona.

```bash
# 1. No SEU computador: chave só para o deploy do GitHub
ssh-keygen -t ed25519 -f otc_deploy -C "github-actions"
ssh-copy-id -i otc_deploy.pub <usuario>@<ip>
ssh -i otc_deploy <usuario>@<ip> 'echo ok'

# 2. Identidade da VPS para o secret VPS_KNOWN_HOSTS (com -p <porta> se não for 22)
ssh-keyscan -t ed25519 <ip>
#    Confira no console do provedor, rodando lá dentro, se a impressão digital é a mesma:
#    ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

3. No GitHub, cadastre `VPS_SSH_KEY` (conteúdo de `otc_deploy`) e `VPS_KNOWN_HOSTS` (a linha
   inteira). Rode o workflow à mão. Deu certo, apague o secret `VPS_PASSWORD` e o arquivo local.
4. Só depois disso, desligue a senha no SSH:

```bash
printf 'PasswordAuthentication no\nPermitRootLogin prohibit-password\n' \
  | sudo tee /etc/ssh/sshd_config.d/00-otc.conf
sudo sshd -t && sudo systemctl reload ssh

# Firewall: entra só SSH e web. Se o SSH usa outra porta, libere ESSA antes do enable.
sudo ufw default deny incoming && sudo ufw default allow outgoing
sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw enable

# Correções automáticas e bloqueio de tentativas de senha
sudo apt install unattended-upgrades fail2ban && sudo dpkg-reconfigure -plow unattended-upgrades
```

⚠️ **O Docker passa por cima do `ufw`.** Uma porta publicada como `8080:8080` fica aberta na internet
mesmo com o firewall ligado. Veja com `docker ps`: deve aparecer `127.0.0.1:8080->8080`. Se aparecer
`0.0.0.0:8080`, recrie o contêiner com `-p 127.0.0.1:8080:8080` (o Caddy continua alcançando, se
rodar direto na VPS). O script de deploy copia a porta do contêiner anterior, então basta fazer uma vez.

O usuário do deploy consegue tudo o que o Docker consegue, ou seja, equivale a root. Por isso a
chave dele fica só no secret do GitHub.

## 6. Proteções do navegador (`vercel.json`)

| cabeçalho | por quê |
|---|---|
| `Content-Security-Policy` | já vale: sem plugins, sem `<base>` externo, formulário só para o próprio site, moldura só do Discord |
| `Content-Security-Policy-Report-Only` | a política completa, **em teste**: só avisa no console, não bloqueia |
| `Strict-Transport-Security` | dois anos de HTTPS obrigatório; sem `includeSubDomains`, para não afetar outros subdomínios |
| `Permissions-Policy` | desliga câmera, microfone, localização, USB etc.; controle, tela cheia e som ficam livres |
| `Cross-Origin-Opener-Policy` | outra aba não controla a nossa; `allow-popups` mantém os links externos |

De onde vem cada origem: Neon Auth (`*.neon.tech`, `*.neon.build`), servidor de jogo
(`*.onlinetechchallenge.com.br`), Discord (avatares e atividade), Poly Haven (fundos 3D),
`localhost` (painel de LAN), `wasm-unsafe-eval` (física Rapier) e o hash do script de tema.

**Para passar a valer:** com o site publicado, abra o console (F12) e percorra login por e-mail e
Google, recuperação de senha, partida on-line 2D e 3D, replay com exportação de vídeo, LAN, painel e
a atividade no Discord. Sem avisos de "Report-Only" por uma semana, copie o valor para
`Content-Security-Policy` e apague a linha de teste. Uma prévia com outro servidor de jogo precisa
do endereço dele em `connect-src`. Depois de mexer no script do `index.html`, rode
`node scripts/webaudit.mjs`, que mostra o hash novo.

**Anúncios:** a etiqueta do AdSense do DSIM original carregava em todas as páginas, inclusive no
login. Agora ela só entra se `VITE_ADSENSE_CLIENT` estiver definida na Vercel. O AdSense não
funciona com uma lista fixa de origens; ligar anúncios exige rever a CSP. Com público menor de
idade, decida isso com calma.

## 7. Se algo der errado

1. **Anote a hora** em que soube e quem avisou. Os prazos legais contam daí.
2. **Contenha sem apagar provas.** Conta de administrador invadida: troque a senha, encerre as
   sessões e tire o id de `ADMIN_USER_IDS`. Banco exposto: troque a senha no Neon. VPS suspeita:
   tire um *snapshot* no provedor antes de mexer. Se preciso, feche o site pelo painel de admin.
3. **Guarde os registros:** logs do contêiner (`docker logs`), do Caddy, do GitHub Actions, da Vercel,
   do Neon e a auditoria do admin.
4. **Troque todas as chaves** que o ponto invadido alcançava.
5. **Descubra o alcance:** quais dados, quantas pessoas, quantas crianças e adolescentes, desde quando.
6. **Comunique, se houver risco ou dano relevante** (LGPD, art. 48; Resolução CD/ANPD nº 15/2024):
   - à **ANPD** e às **pessoas afetadas**, em **três dias úteis** a partir de quando se soube que
     dados pessoais foram atingidos;
   - a comunicação à ANPD pode ser completada em até 20 dias úteis;
   - agentes de pequeno porte podem ter prazo em dobro. Não conte com isso sem confirmar;
   - dados de crianças e adolescentes pesam na avaliação de risco. Avise também os responsáveis.

   Prazos conferidos em 2026-12-22 em resumos publicados da resolução. Confirme no site da ANPD e
   com um advogado no momento do incidente.
7. **Registre** o incidente mesmo que não comunique, e guarde por pelo menos cinco anos.
8. **Restaure e explique:** volte o banco para antes do problema, publique a correção e conte aos
   usuários, em linguagem simples, o que houve e o que devem fazer.

Deixe definido **antes** do lançamento: quem decide, quem fala com os usuários, o encarregado de
dados (DPO) e o contato que aparece na política de privacidade.
