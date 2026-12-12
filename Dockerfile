# =========================================================================
# Stage 1: Build React Application
# =========================================================================
FROM node:22-alpine AS builder

WORKDIR /app

# Install dependencies with clean cache
COPY package.json package-lock.json ./
RUN npm ci

# Copy project source
COPY . .

# Set production environment variables
ENV NODE_ENV=production
ENV VITE_BASE_PATH=/neuro-series/
ARG VITE_APP_ENV=production
ARG VITE_API_BASE_URL=/neuro-series/api
ARG VITE_MQTT_PUBLIC_HOST=api.neurolinx.in
ARG VITE_MQTT_PUBLIC_PORT=1887
ARG VITE_ALEXA_SKILL_ASIN
ARG VITE_ALEXA_SKILL_URL
ENV VITE_APP_ENV=${VITE_APP_ENV}
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_MQTT_PUBLIC_HOST=${VITE_MQTT_PUBLIC_HOST}
ENV VITE_MQTT_PUBLIC_PORT=${VITE_MQTT_PUBLIC_PORT}
ENV VITE_ALEXA_SKILL_ASIN=${VITE_ALEXA_SKILL_ASIN}
ENV VITE_ALEXA_SKILL_URL=${VITE_ALEXA_SKILL_URL}
ARG BUILD_REVISION=development
ENV BUILD_REVISION=${BUILD_REVISION}

# Build optimized production bundle
RUN npm run build

# =========================================================================
# Stage 2: Production Nginx Server
# =========================================================================
FROM nginx:1.27-alpine AS runner
ARG BUILD_REVISION=development
LABEL org.opencontainers.image.revision="${BUILD_REVISION}"

# Remove default Nginx website
RUN rm -rf /usr/share/nginx/html/*

# Copy security-hardened Nginx configuration
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Copy build artifacts to both /neuro-series/ subpath and root
COPY --from=builder /app/dist /usr/share/nginx/html/neuro-series
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

# Health check
HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/neuro-series/api/health || exit 1

CMD ["nginx", "-g", "daemon off;"]
