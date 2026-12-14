# Frontend (production). Build context: repository root (npm workspaces).
FROM node:22-alpine AS builder

WORKDIR /repo

COPY package.json package-lock.json ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/anivexa-api/package.json apps/anivexa-api/package.json

RUN npm ci

COPY apps/frontend ./apps/frontend

WORKDIR /repo/apps/frontend
RUN npm run build

# Production stage
FROM nginx:alpine AS runner

COPY --from=builder /repo/apps/frontend/dist /usr/share/nginx/html
COPY apps/frontend/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
