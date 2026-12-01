FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY client/package.json ./client/
COPY server/package.json ./server/
COPY shared/package.json ./shared/
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY client/ ./client/
COPY server/ ./server/
COPY shared/ ./shared/
COPY scripts/ ./scripts/
RUN npm run build

FROM node:22-bookworm-slim AS game-server
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
COPY client/package.json ./client/
COPY server/ ./server/
COPY shared/ ./shared/
RUN npm ci --omit=dev --ignore-scripts --workspace=@lake/server --workspace=@lake/shared && npm cache clean --force
COPY server/ ./server/
COPY shared/ ./shared/
USER node
EXPOSE 2567
CMD ["node", "server/index.ts"]

FROM nginx:stable-alpine AS game-web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist/ /usr/share/nginx/html/
