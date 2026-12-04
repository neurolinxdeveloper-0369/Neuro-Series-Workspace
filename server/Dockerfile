# Build stage
FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

# Production stage
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ARG BUILD_REVISION=development
ENV BUILD_REVISION=${BUILD_REVISION}
LABEL org.opencontainers.image.revision="${BUILD_REVISION}"

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

EXPOSE 3056

CMD ["node", "dist/index.js"]
