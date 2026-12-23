#!/usr/bin/env bash
# CÓPIA DIÁRIA DO BANCO (Neon) PARA O DISCO DA VPS, COM TESTE DE RESTAURAÇÃO.
#
# Roda NA VPS, enviada por SSH pelo workflow .github/workflows/backup-banco.yml. O plano grátis do
# Neon volta só 6 horas; isto guarda KEEP dias, fora do Neon. Cada cópia é restaurada num Postgres
# temporário, sem rede, antes de valer: cópia que não restaura não é backup.
#
# A cópia tem dados pessoais: pasta 0700, arquivos 0600, e nada do conteúdo vai para o log, que é
# público. Para restaurar de verdade: docs/deploy.md, "Backup do banco".
set -euo pipefail
umask 077

DIR="${BACKUP_DIR:-/opt/otc-backups}"
KEEP="${BACKUP_KEEP:-14}"
CONTAINER="${BACKUP_CONTAINER:-otcsim}"
# a mesma versão principal do banco: pg_dump mais velho que o servidor recusa
IMAGE="${BACKUP_IMAGE:-postgres:18-alpine}"
MIN_FREE_MB="${BACKUP_MIN_FREE_MB:-1024}"
# as partidas rodam nesta máquina: a cópia não pode disputar processador com elas
LIMITS=(--cpus 0.5 --memory 768m)

fail() { echo "ERRO: $*" >&2; exit 1; }

mkdir -p "$DIR"
chmod 700 "$DIR"
free=$(df -Pm "$DIR" | awk 'NR==2 {print $4}')
[ "$free" -ge "$MIN_FREE_MB" ] || fail "só há ${free} MB livres no disco; preciso de ${MIN_FREE_MB} MB."

dsn=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$CONTAINER" | sed -n 's/^DATABASE_URL=//p' | head -1)
[ -n "$dsn" ] || fail "o contêiner $CONTAINER não tem DATABASE_URL."
if ! [[ "$dsn" =~ ^postgres(ql)?://([^:/@]+):([^@/]+)@([^:/?]+)(:([0-9]+))?/([^?]+) ]]; then
  fail "DATABASE_URL não tem o formato esperado."
fi
user=${BASH_REMATCH[2]} pass=${BASH_REMATCH[3]} host=${BASH_REMATCH[4]} port=${BASH_REMATCH[6]:-5432} db=${BASH_REMATCH[7]}
case "$user$pass$db" in *%*) fail "usuário, senha ou banco com caractere codificado (%): ajuste o script." ;; esac
# pg_dump precisa de uma sessão de verdade: o endereço direto, não o "-pooler"
host=${host/-pooler./.}

tmp=$(mktemp -d "$DIR/.novo-XXXXXX")
probe="otc-backup-teste-$$"
cleanup() {
  docker rm -f "$probe" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

# a senha vai por arquivo 0600: argumento de processo aparece no "ps"
{
  printf 'PGHOST=%s\nPGPORT=%s\nPGUSER=%s\nPGPASSWORD=%s\nPGDATABASE=%s\n' "$host" "$port" "$user" "$pass" "$db"
  printf 'PGSSLMODE=%s\nPGSSLROOTCERT=%s\nPGCONNECT_TIMEOUT=30\n' "${BACKUP_SSLMODE:-verify-full}" "${BACKUP_SSLROOTCERT-system}"
} > "$tmp/env"

echo "==> copiando o banco"
docker run --rm "${LIMITS[@]}" --env-file "$tmp/env" "$IMAGE" \
  pg_dump --format=custom --compress=6 --no-owner --no-privileges > "$tmp/otc.dump"
rm -f "$tmp/env"
[ -s "$tmp/otc.dump" ] || fail "a cópia saiu vazia."

echo "==> testando a restauração num Postgres temporário"
docker run -d --rm --name "$probe" --network none "${LIMITS[@]}" -e POSTGRES_HOST_AUTH_METHOD=trust "$IMAGE" >/dev/null
ready=
for _ in $(seq 1 60); do
  # -h 127.0.0.1: o servidor provisório da inicialização só atende pelo socket, e cai em seguida
  if docker exec "$probe" pg_isready -q -h 127.0.0.1 -U postgres 2>/dev/null; then ready=1; break; fi
  sleep 1
done
[ -n "$ready" ] || fail "o Postgres de teste não subiu."
docker exec "$probe" createdb -h 127.0.0.1 -U postgres teste
docker exec -i "$probe" pg_restore -h 127.0.0.1 -U postgres -d teste --no-owner --no-privileges --exit-on-error < "$tmp/otc.dump"
ok=$(docker exec "$probe" psql -h 127.0.0.1 -U postgres -d teste -Atc \
  "select (select count(*) > 0 from public.profiles) and (select count(*) > 0 from public.schema_migrations) and (select count(*) > 0 from neon_auth.\"user\")")
[ "$ok" = t ] || fail "a cópia restaurou sem as contas."

# só agora ela substitui a do dia e as antigas podem sair
name="otc-$(date -u +%Y-%m-%d).dump"
mv -f "$tmp/otc.dump" "$DIR/$name"
mapfile -t old < <(find "$DIR" -maxdepth 1 -type f -name 'otc-????-??-??.dump' | sort -r | tail -n "+$((KEEP + 1))")
[ "${#old[@]}" -eq 0 ] || rm -f -- "${old[@]}"
total=$(find "$DIR" -maxdepth 1 -type f -name 'otc-????-??-??.dump' | wc -l)
echo "OK: $name restaurada com sucesso ($(du -m "$DIR/$name" | cut -f1) MB); $total cópia(s) guardada(s), no máximo $KEEP"
