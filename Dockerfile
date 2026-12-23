ARG NODE_IMAGE=node:26-bookworm-slim
FROM ${NODE_IMAGE} AS base
WORKDIR /app

# Electron's Linux runtime needs these shared libraries even when the source is
# also used for the browser preview.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libasound2 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libgbm1 \
    libgtk-3-0 libnss3 libx11-xcb1 libxkbcommon0 libxcomposite1 \
    libxdamage1 libxfixes3 libxrandr2 libxshmfence1 \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN chown -R node:node /app
USER node

FROM base AS web
EXPOSE 5173
CMD ["npx", "vite", "--host", "0.0.0.0"]

FROM base AS desktop
EXPOSE 5173
CMD ["npm", "run", "dev"]
