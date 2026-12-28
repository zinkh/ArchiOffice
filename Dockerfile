FROM node:22-slim

# Image SANS agents : le module d'agents est un dépôt privé, qui porte sa propre image de production.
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

# Declare build-time args so DigitalOcean's --build-arg values reach RUN npm run build
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_SENTRY_DSN
ARG VITE_TURNSTILE_SITE_KEY
ARG VITE_GOOGLE_CLIENT_ID
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN
ENV VITE_TURNSTILE_SITE_KEY=$VITE_TURNSTILE_SITE_KEY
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
