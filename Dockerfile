# Niveshaay Deal Pipeline: production image.
# Next.js standalone server + LibreOffice (PPTX → PDF) + a self-contained Prisma CLI for migrations.
# Strict by design: the build context is an allow-list (.dockerignore), no secret is baked in (every setting comes
# from the runtime environment), the app runs as a non-root user, and the runtime image carries no build tools.

ARG NODE_IMAGE=node:22-bookworm-slim

# ─── Dependencies (incl. dev deps needed to build) ───────────────────────────
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false NPM_CONFIG_AUDIT=false
COPY package.json package-lock.json ./
# --ignore-scripts: no package install scripts run with access to the build (the Prisma client is generated below).
RUN npm ci --ignore-scripts

# ─── Build ───────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 NPM_CONFIG_UPDATE_NOTIFIER=false
# Prisma needs OpenSSL to pick its engine.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Build-time placeholders only (nothing connects during the build); real values come from the runtime environment.
ENV BUILD_ENV="DB_HOST=build.invalid DB_USER=build DB_PASS=build DB_NAME=build DB_SSL=disable AWS_S3_ENDPOINT_URL=https://build.invalid AWS_S3_BUCKET_NAME=build AWS_S3_FOLDER=build AWS_ACCESS_KEY_ID=build AWS_SECRET_ACCESS_KEY=build STORAGE_ENCRYPTION_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
RUN env $BUILD_ENV npx prisma generate && env $BUILD_ENV npm run build

# ─── Migrator: Prisma CLI with all its dependencies, isolated from the app ───
FROM ${NODE_IMAGE} AS migrator
WORKDIR /migrate
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false NPM_CONFIG_AUDIT=false
RUN npm init -y >/dev/null \
 && npm pkg set overrides.mysql2=^3.24.5 overrides.deepmerge-ts=^8.0.2 \
 && npm install prisma@7.10.0 dotenv@18 \
 && npm cache clean --force
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY prisma/migrations ./prisma/migrations
COPY prisma.config.ts ./
COPY src/lib/db-config.ts ./src/lib/db-config.ts
COPY certs ./certs

# ─── Runtime ─────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS runner
LABEL org.opencontainers.image.title="Niveshaay Deal Pipeline" \
      org.opencontainers.image.description="Internal deal and portfolio tracker (login-only, confidential data)"
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 TZ=Asia/Kolkata \
    NPM_CONFIG_UPDATE_NOTIFIER=false
# LibreOffice (headless) converts PPTX decks to PDF so the model can read charts and images (SPEC §9.1).
# poppler-utils (pdftoppm) draws deck pages for the connector's get_page_images (SPEC §18.2).
# No curl or other network tools: the health check below uses Node's own fetch.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libreoffice-impress poppler-utils fonts-dejavu-core ca-certificates openssl \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd -r app && useradd -r -g app -m -d /home/app app \
 && chown -R app:app /app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
# Fonts for the funding letter PDF (SPEC §15.16).
COPY --chown=app:app assets ./assets
# Public AWS RDS CA bundle for DB_SSL=verify-full.
COPY --chown=app:app certs ./certs
COPY --from=migrator --chown=app:app /migrate /migrate
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
# Apply pending migrations, then start. `exec` makes node receive SIGTERM directly for a clean shutdown.
CMD ["sh", "-c", "cd /migrate && node node_modules/prisma/build/index.js migrate deploy && cd /app && exec node server.js"]
