# Matteo: one image for the app and its database scripts (migrations, loading the knowledge graph).
# It runs `next start` with the full node_modules rather than the standalone output: pi-ai loads provider SDKs with
# dynamic imports, and the database scripts need tsx.
FROM node:26-bookworm-slim

# curl and perl (shasum) for fetching and verifying Giac.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl perl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
# Giac (GPL-3) is fetched into vendor/giac at build time, not kept in git.
RUN sh scripts/fetch-giac.sh
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["npx", "next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
