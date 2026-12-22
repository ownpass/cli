# Builds a standalone Linux executable: the official Node binary with the bundled client inside.
#   docker build -t ownpass-cli . && docker run --rm -v "$PWD/dist:/out" ownpass-cli cp dist/ownpass /out/
FROM node:26-bookworm-slim
WORKDIR /app
# git fetches @ownpass/web-core, which is installed from a tag of its repository.
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run typecheck && npm test && npm run build
