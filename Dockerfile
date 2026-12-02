FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5197 DEMO_MODE=false
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist/client ./dist/client
COPY server ./server
COPY shared ./shared
COPY dictionary/seed.json ./dictionary/
COPY extension/sense-ranking.js extension/english-scope.js ./extension/
COPY scripts/backup.mjs ./scripts/backup.mjs
COPY package.json ./package.json
RUN mkdir data && chown node:node data
USER node
VOLUME ["/app/data"]
EXPOSE 5197
CMD ["node","server/index.mjs"]
