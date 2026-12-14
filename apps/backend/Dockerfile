# Backend (production). Build context: repository root (npm workspaces).
#   docker build -f apps/backend/Dockerfile .
FROM node:22-alpine AS builder

WORKDIR /repo

RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/anivexa-api/package.json apps/anivexa-api/package.json

RUN npm ci

COPY apps/backend ./apps/backend

WORKDIR /repo/apps/backend
RUN npm run build && npm run db:generate

# Production stage
FROM node:22-alpine AS runner

WORKDIR /repo

ENV NODE_ENV=production

RUN apk add --no-cache dumb-init

COPY package.json package-lock.json ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/anivexa-api/package.json apps/anivexa-api/package.json
COPY --from=builder /repo/node_modules ./node_modules
COPY --from=builder /repo/apps/backend/dist ./apps/backend/dist
COPY --from=builder /repo/apps/backend/prisma ./apps/backend/prisma

WORKDIR /repo/apps/backend

EXPOSE 3000

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/index.js"]
