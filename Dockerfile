# Étape 1 : le module d'agents, dépôt privé facultatif.
# AGENTS_REPO_TOKEN (jeton GitHub en lecture seule sur ArchiOffice-Agents) : présent, les agents sont
# intégrés et une erreur de récupération ARRÊTE la construction ; absent, ArchiOffice se construit sans
# agents. Le jeton ne sert que dans cette étape : l'image finale n'en reçoit que les fichiers.
# AGENTS_REF : branche ou commit à prendre (main par défaut), par exemple pour revenir en arrière.
FROM node:22-slim AS agents
ARG AGENTS_REPO_TOKEN
ARG AGENTS_REF=main
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git \
    && rm -rf /var/lib/apt/lists/*
# Chaque nouvelle version du cœur invalide le cache et reprend donc les agents à jour.
COPY . /coeur
WORKDIR /module
RUN sh /coeur/scripts/fetch-agents.sh /module

# Étape 2 : l'application.
FROM node:22-slim

# poppler-utils fournit pdftoppm, utilisé par packages/archioffice-ai/src/
# ocr.ts pour rendre en image les pages d'un PDF scanné avant
# reconnaissance de caractères. Sans lui, l'OCR des PDF est simplement
# désactivé (celui des images continue de fonctionner) et l'agent le signale.
# chromium rend le PDF du dossier de références (server/referencesDossier/render.ts,
# playwright-core sans navigateur téléchargé) ; fonts-liberation fournit le repli
# Arial/Helvetica si Source Sans 3 manquait.
ENV CHROMIUM_PATH=/usr/bin/chromium

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    poppler-utils \
    chromium \
    fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json .npmrc* ./
RUN npm ci

COPY . .
COPY --from=agents /module/ packages/archioffice-agents/

# Declare build-time args so DigitalOcean's --build-arg values reach RUN npm run build
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_SENTRY_DSN
ARG VITE_TURNSTILE_SITE_KEY
ARG VITE_UMAMI_WEBSITE_ID
ARG VITE_GOOGLE_CLIENT_ID
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN
ENV VITE_TURNSTILE_SITE_KEY=$VITE_TURNSTILE_SITE_KEY
ENV VITE_UMAMI_WEBSITE_ID=$VITE_UMAMI_WEBSITE_ID
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID

RUN npm run build

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

# Serveur compilé au build (dist-api/, scripts/build-server.mjs) et lancé par
# node directement : ni tsx qui recompilait tout le TypeScript à chaque
# démarrage (une vingtaine de secondes, ~180 Mo de plus en mémoire), ni npm qui
# restait en processus parent sans rien faire.
CMD ["node", "--import", "./dist-api/instrument.mjs", "dist-api/server.mjs"]
