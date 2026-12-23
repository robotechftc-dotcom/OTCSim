#!/usr/bin/env bash
# CONFERÊNCIA DE SEGURANÇA DA VPS: SÓ OLHA, NÃO MUDA NADA.
#
# Roda NA VPS, enviada por SSH pelo workflow .github/workflows/vps-conferencia.yml, que cifra a
# saída (o registro do GitHub é público). Não instala, não reinicia e não grava arquivo. Nunca
# imprime senha, chave nem VALOR de variável (só os nomes), nem endereço de visitante do site. Das
# entradas ACEITAS por SSH mostra hora e endereço: é como se separa um deploy de um invasor.
set -uo pipefail
export LC_ALL=C

h() { printf '\n## %s\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }

h sistema
(. /etc/os-release && echo "so: $PRETTY_NAME")
echo "kernel: $(uname -r)"
echo "ligada: $(uptime -p 2>/dev/null)"
echo "usuario_root: $([ "$(id -u)" = 0 ] && echo sim || echo nao)"
echo "reinicio_pendente: $([ -e /var/run/reboot-required ] && echo sim || echo nao)"
df -Pm / | awk 'NR==2 {print "disco_livre_mb: "$4" ("$5" usado)"}'
free -m | awk '/^Mem:/ {print "memoria_mb: total "$2" disponivel "$7}'

h atualizacoes
if have apt-get; then
  # -s só simula, sobre a lista que a máquina já tem
  apt-get -s -o Debug::NoLocking=true -o Dir::Log::Planner=/dev/null -o Dir::Log::Solver=/dev/null upgrade 2>/dev/null | awk '/^Inst/ {n++; if (/[Ss]ecurity/) s++} END {print "pendentes: "n+0"\npendentes_seguranca: "s+0}'
  echo "lista_atualizada_em: $(stat -c %y /var/lib/apt/periodic/update-success-stamp 2>/dev/null | cut -d. -f1 || true)"
  echo "unattended_upgrades: $(systemctl is-enabled unattended-upgrades 2>/dev/null || echo ausente)"
  apt-config dump 2>/dev/null | grep -E '^APT::Periodic::(Update-Package-Lists|Unattended-Upgrade) '
fi

h ssh
conf=$(sshd -T 2>/dev/null || /usr/sbin/sshd -T 2>/dev/null || true)
grep -Ei '^(port|passwordauthentication|kbdinteractiveauthentication|permitrootlogin|pubkeyauthentication|permitemptypasswords|maxauthtries|x11forwarding|allowusers|allowgroups) ' <<<"$conf" || echo "sem acesso a configuracao"
for f in /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys; do
  [ -r "$f" ] && echo "chaves em $f: $(grep -cE '(ssh-|ecdsa-|sk-)' "$f") (com restrict: $(grep -c '^restrict' "$f")), permissao $(stat -c %a "$f")"
done

h entradas_ssh_7_dias
if have journalctl; then
  log=$(journalctl -q --since '-7 days' -t sshd -t sshd-session --no-pager -o cat 2>/dev/null || true)
  echo "aceitas_por_senha: $(grep -c '^Accepted password' <<<"$log")"
  echo "aceitas_por_chave: $(grep -c '^Accepted publickey' <<<"$log")"
  echo "enderecos_que_entraram_por_senha: $(sed -n 's/^Accepted password for .* from \([^ ]*\) port.*/\1/p' <<<"$log" | sort -u | grep -c .)"
  echo "recusadas: $(grep -cE '^(Failed password|Invalid user|Connection (closed|reset) by (invalid|authenticating))' <<<"$log")"
  echo "enderecos_recusados: $(sed -nE 's/^Failed password for .* from ([^ ]+) port.*/\1/p' <<<"$log" | sort -u | grep -c .)"
  echo "primeira_linha_do_ssh: $(journalctl -q --since '-30 days' -t sshd -t sshd-session --no-pager -o short-iso --utc 2>/dev/null | head -1 | cut -c1-25)"
  h entradas_aceitas_30_dias_utc
  journalctl -q --since '-30 days' -t sshd -t sshd-session --no-pager -o short-iso --utc 2>/dev/null |
    sed -nE 's/^([^ ]+) .*Accepted (password|publickey) for ([^ ]+) from ([^ ]+) port.*/\1 \2 \3 \4/p'
  h sessoes_registradas
  last -F -w -n 40 2>/dev/null | grep -vE '^(reboot|wtmp|$)' | head -40
fi
echo "fail2ban: $(systemctl is-active fail2ban 2>/dev/null || true)"

h contas
echo "com_uid_0: $(awk -F: '$3==0' /etc/passwd | wc -l)"
echo "com_terminal: $(awk -F: '$7 !~ /(nologin|false|sync|halt|shutdown)$/' /etc/passwd | wc -l)"
echo "com_senha_definida: $(awk -F: '$2 ~ /^\$/' /etc/shadow 2>/dev/null | wc -l)"

h agendamentos_e_servicos_instalados
for f in /var/spool/cron/crontabs/* /etc/crontab /etc/cron.d/*; do
  [ -f "$f" ] && echo "$f: $(grep -cvE '^[[:space:]]*(#|$|[A-Z_]+=)' "$f") linha(s), alterado $(stat -c %y "$f" | cut -d. -f1)"
done
find /etc/systemd/system -maxdepth 1 -type f -printf '%f %TY-%Tm-%Td\n' 2>/dev/null
echo "processos que mais usam CPU:"
ps -eo pcpu,user,comm --sort=-pcpu 2>/dev/null | sed -n 2,7p

h firewall
have ufw && ufw status verbose 2>/dev/null | sed -n 1,30p
have firewall-cmd && echo "firewalld: $(firewall-cmd --state 2>&1)"
if have iptables; then
  iptables -S INPUT 2>/dev/null | head -1
  echo "regras_INPUT: $(iptables -S INPUT 2>/dev/null | grep -c '^-A')"
  echo "regras_DOCKER-USER: $(iptables -S DOCKER-USER 2>/dev/null | grep -cE -- '-j (DROP|REJECT)')"
fi

h portas_escutando
ss -H -tulnp 2>/dev/null | awk '{p=$7; sub(/^users:\(\("/,"",p); sub(/".*/,"",p); print $1, $5, p}' | sort -u

h docker
if have docker; then
  docker ps --format '{{.Names}} | {{.Image}} | {{.Ports}} | {{.Status}}'
  for c in $(docker ps -q); do
    docker inspect -f '{{.Name}} usuario={{.Config.User}} privilegiado={{.HostConfig.Privileged}} rede={{.HostConfig.NetworkMode}} log={{.HostConfig.LogConfig.Type}} {{.HostConfig.LogConfig.Config}}' "$c"
    docker inspect -f '{{range .Mounts}}  monta {{.Type}} em {{.Destination}}{{"\n"}}{{end}}' "$c" | grep . || true
  done
  echo "variaveis do otcsim (só nomes): $(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' otcsim 2>/dev/null | sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' | sort | tr '\n' ' ')"
fi

h servicos
for s in caddy nginx apache2 mysql mariadb postgresql redis-server vsftpd; do
  a=$(systemctl is-active "$s" 2>/dev/null || true); [ "$a" = active ] && echo "$s: ativo"
done
have caddy && echo "caddy: $(caddy version 2>/dev/null | cut -d' ' -f1)"

h arquivos_sensiveis
for f in /opt/otc-backups /opt/otcsim /opt/otcsim/.env /etc/shadow /etc/ssh/ssh_host_ed25519_key; do
  [ -e "$f" ] && stat -c '%n %a %U' "$f"
done
find /root /home /opt /srv /var/www -maxdepth 3 -name '.env*' ! -name '*.example' -type f -printf '%p %m %u\n' 2>/dev/null | head
echo "copias_do_banco: $(find /opt/otc-backups -name 'otc-*.dump' 2>/dev/null | wc -l)"
echo FIM
