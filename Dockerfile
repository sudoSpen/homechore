FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=8090
# These two only change when a dependency does, so most updates reuse the download below.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY VERSION ./
COPY src ./src
COPY public ./public
USER node
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD wget -qO- http://127.0.0.1:8090/api/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
