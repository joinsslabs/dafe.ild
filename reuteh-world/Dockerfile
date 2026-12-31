FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data/pg
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/sim ./sim
COPY --from=build /app/shared ./shared
COPY --from=build /app/tools ./tools
RUN mkdir -p /data && chown node /data
USER node
VOLUME /data
EXPOSE 8080
CMD ["node", "server/index.js"]
