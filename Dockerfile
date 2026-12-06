FROM node:22-slim AS base
WORKDIR /app

# Install native build tools for better-sqlite3
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000

VOLUME ["/app/data"]
EXPOSE 3000

CMD ["npx", "tsx", "server.ts"]
