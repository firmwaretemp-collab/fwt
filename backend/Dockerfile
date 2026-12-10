FROM node:20-bookworm-slim
WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force

COPY src ./src

USER node
EXPOSE 5000
CMD ["node", "src/server.js"]