# base: small image, no browser (API filings, everything else)
FROM node:26-bookworm-slim AS base
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev --omit=optional
COPY src ./src
COPY public ./public
COPY recipes ./recipes
COPY bin ./bin
RUN mkdir -p data uploads && chown -R node:node /app
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]

# browser: adds Playwright + Chromium for comune/ISTAT recipes (about 1 GB larger)
# the version of the image and of playwright in package-lock.json must be the same: the image brings the browser for it
FROM mcr.microsoft.com/playwright:v1.64.0-noble AS browser
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY recipes ./recipes
COPY bin ./bin
RUN mkdir -p data uploads && chown -R pwuser:pwuser /app
USER pwuser
EXPOSE 3000
CMD ["node", "src/server.js"]
