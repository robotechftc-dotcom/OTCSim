#!/usr/bin/env bash
# Autoriza a chave PÚBLICA do deploy na VPS e mostra a identidade dela (para VPS_KNOWN_HOSTS).
# Roda NA VPS, enviado por SSH pelo workflow .github/workflows/vps-chave-ssh.yml. Pode ser
# repetido: não duplica a linha, e não apaga nem altera as outras chaves nem a entrada por senha.
set -euo pipefail

blob="${DEPLOY_PUBKEY:?falta DEPLOY_PUBKEY}"
if ! [[ "$blob" =~ ^AAAAC3NzaC1lZDI1NTE5[A-Za-z0-9+/=]+$ ]]; then
  echo "ERRO: DEPLOY_PUBKEY não é uma chave pública ed25519." >&2
  exit 1
fi

umask 077
mkdir -p "$HOME/.ssh"
file="$HOME/.ssh/authorized_keys"
touch "$file"
if grep -qF -- "$blob" "$file"; then
  echo "==> a chave do deploy já estava autorizada"
else
  # O arquivo pode não terminar em quebra de linha: sem isto, a chave nova colaria na última.
  [ -s "$file" ] && [ -n "$(tail -c1 "$file")" ] && echo >> "$file"
  # restrict: a chave roda comandos (o deploy precisa), mas não abre túneis nem terminal.
  printf 'restrict ssh-ed25519 %s otc-deploy\n' "$blob" >> "$file"
  echo "==> chave do deploy autorizada"
fi
# o sshd ignora o arquivo se outra pessoa puder escrever nele
chmod 700 "$HOME/.ssh"
chmod 600 "$file"

if conf=$(sshd -T 2>/dev/null || /usr/sbin/sshd -T 2>/dev/null); then
  echo "==> configuração do SSH na VPS"
  grep -Ei '^(pubkeyauthentication|permitrootlogin|authorizedkeysfile) ' <<<"$conf" || true
fi

host=/etc/ssh/ssh_host_ed25519_key.pub
if [ ! -r "$host" ]; then
  echo "ERRO: a VPS não tem chave de identidade ed25519 ($host)." >&2
  exit 1
fi
echo "==> impressão digital da VPS: $(ssh-keygen -lf "$host" | awk '{print $2}')"
echo "==> copie a linha abaixo INTEIRA para o secret VPS_KNOWN_HOSTS:"
# "*" no lugar do IP: o GitHub esconde o IP do log, e a máquina do deploy só fala com a VPS.
echo "* $(awk '{print $1" "$2}' "$host")"
