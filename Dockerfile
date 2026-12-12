# syntax=docker/dockerfile:1

# ---- build the Vue client --------------------------------------------------
FROM node:24-alpine AS client
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci --workspace client --include-workspace-root=false
COPY client client
RUN npm run build -w client

# ---- runtime: game server + static client ---------------------------------
FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 \
    DATABASE_FILE=/data/poker.sqlite CLIENT_DIST=/app/client/dist
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace server --include-workspace-root=false --omit=dev && npm cache clean --force
COPY server/src server/src
COPY --from=client /app/client/dist client/dist
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server/src/index.js"]
