#!/bin/sh
# Récupère le module d'agents (dépôt privé) dans le dossier donné. Voir Dockerfile.
# Sans AGENTS_REPO_TOKEN : ne fait rien, ArchiOffice se construit sans agents.
set -eu
cible="$1"
depot="${AGENTS_REPO_URL:-https://github.com/zinkh/ArchiOffice-Agents.git}"
ref="${AGENTS_REF:-main}"
if [ -z "${AGENTS_REPO_TOKEN:-}" ]; then
  echo "AGENTS_REPO_TOKEN absent : construction SANS agents."
  exit 0
fi
# Jeton passé en en-tête : il n'est écrit ni dans l'adresse, ni dans la configuration de Git.
entete="Authorization: Basic $(printf 'x-access-token:%s' "$AGENTS_REPO_TOKEN" | base64 | tr -d '\n')"
cd "$cible"
git init -q .
GIT_TERMINAL_PROMPT=0 git -c "http.extraHeader=$entete" fetch -q --depth 1 "$depot" "$ref"
git checkout -q FETCH_HEAD
version="$(git rev-parse --short HEAD)"
rm -rf .git
# `agentsAvailable` marque les versions compatibles avec le cœur séparé (celle de juin 2026 ne l'est pas).
grep -qs agentsAvailable src/client/index.ts || { echo "Le dépôt d'agents ($ref, $version) ne contient pas une version compatible." >&2; exit 1; }
echo "Agents intégrés : $ref ($version)."
