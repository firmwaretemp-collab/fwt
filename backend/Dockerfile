FROM node:20-bookworm-slim
WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force

COPY src ./src
RUN mkdir -p /app/.cache/transformers \
    && chown -R node:node /app/.cache

USER node
EXPOSE 5000
CMD ["node", "src/server.js"]