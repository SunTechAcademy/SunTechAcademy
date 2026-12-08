FROM node:24-bookworm-slim
ENV NODE_ENV=production TZ=Asia/Tokyo
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --chown=node:node lib ./lib
COPY --chown=node:node sql ./sql
COPY --chown=node:node members.json ./members.json
USER node
CMD ["node", "lib/main.js"]
