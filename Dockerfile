# The site as one Node server for Fly.io (docs/DESIGN.md §2 "Hosting").
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Applied by the server when it starts (src/lib/db.ts).
COPY --from=build /app/migrations ./migrations
EXPOSE 8080
CMD ["node", "dist/server/entry.mjs"]
