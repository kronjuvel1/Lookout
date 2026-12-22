# syntax=docker/dockerfile:1
# Lookout for i container image: Node.js + unixODBC + the IBM i Access ODBC driver.
ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm-slim AS base
WORKDIR /app
ENV NODE_ENV=production

# Build the native odbc module against unixODBC in a throwaway stage.
FROM base AS deps
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ unixodbc-dev \
 && rm -rf /var/lib/apt/lists/*
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

FROM base AS runtime
# IBM publishes the driver for amd64 and ppc64le. On other platforms the image still
# builds and runs in demo mode.
ARG WITH_IBMI_DRIVER=true
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl unixodbc \
 && arch="$(dpkg --print-architecture)" \
 && if [ "$WITH_IBMI_DRIVER" = "true" ] && { [ "$arch" = "amd64" ] || [ "$arch" = "ppc64el" ]; }; then \
      curl -fsSL https://public.dhe.ibm.com/software/ibmi/products/odbc/debs/dists/1.1.0/ibmi-acs-1.1.0.list \
        > /etc/apt/sources.list.d/ibmi-acs-1.1.0.list \
      && apt-get update && apt-get install -y --no-install-recommends ibm-iaccess; \
    else echo "Skipping the IBM i Access ODBC driver on $arch"; fi \
 && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/* \
 # Lookout for i runs with node alone; drop npm (and its bundled dependencies) from the runtime image.
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY public ./public
COPY scripts ./scripts

# /data is where the compose files mount a volume for history, incidents, audit and schedules.
# Owned by node so a new named volume starts out writable by the server.
RUN mkdir -p /data && chown node:node /data

ENV BIND=0.0.0.0 PORT=8080
EXPOSE 8080
USER node
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/server.js"]
