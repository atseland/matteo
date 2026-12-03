# Matteo: one image for the app and its database scripts (migrations, loading the knowledge graph).
# It runs `next start` with the full node_modules rather than the standalone output: pi-ai loads provider SDKs with
# dynamic imports, and the database scripts need tsx.
# Three stages, so curl and perl (for fetching and verifying Giac) stay out of the image that runs.

# --- Giac (GPL-3) is fetched at build time, not kept in git, and must match the hash in scripts/fetch-giac.sh.
FROM node:26.14.0-bookworm-slim AS giac
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl perl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY scripts/fetch-giac.sh scripts/
# fetch-giac.sh only warns on a wrong hash; the build must fail instead.
RUN sh scripts/fetch-giac.sh \
  && echo "$(sed -n 's/^SHA=//p' scripts/fetch-giac.sh)  vendor/giac/giacwasm.js" | sha256sum -c -

# --- Dependencies and the production build.
FROM node:26.14.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
COPY --from=giac /app/vendor/giac vendor/giac
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# --- What runs: the built app with its full node_modules, the migrations and the database scripts.
FROM node:26.14.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 3000
# Not npx: npm would write its logs under the home directory, and the container's root filesystem is read-only.
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
