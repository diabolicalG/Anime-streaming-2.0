# Anivexa sidecar (port 4000). Build context: repository root.
FROM node:22-alpine

WORKDIR /repo

RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/anivexa-api/package.json apps/anivexa-api/package.json

RUN npm ci --omit=dev

COPY apps/anivexa-api ./apps/anivexa-api

WORKDIR /repo/apps/anivexa-api

ENV PORT=4000
EXPOSE 4000

CMD ["node", "server.js"]
