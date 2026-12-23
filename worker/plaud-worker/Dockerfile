# PLAUD worker image. Requires a persistent volume mounted at /root/.plaud so the
# OAuth tokens survive restarts, and the @plaud-ai/cli installed in the image.
FROM node:20-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json ./
COPY index.js ./

# Install the PLAUD CLI (browser OAuth; tokens are written to ~/.plaud/tokens.json).
RUN npm install -g @plaud-ai/cli

EXPOSE 8787
CMD ["node", "index.js"]
