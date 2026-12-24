# PLAUD worker image (deploys to Railway). Requires a persistent Railway volume
# mounted at /root/.plaud so the OAuth tokens survive restarts, and the
# @plaud-ai/cli installed in the image.
FROM node:20-slim

ENV NODE_ENV=production
ENV HOME=/root
WORKDIR /app

COPY package.json ./
COPY index.js ./

# Install the PLAUD CLI (browser OAuth; tokens are written to ~/.plaud/tokens.json).
RUN npm install -g @plaud-ai/cli

# Create the token directory (backed by the persistent Railway volume).
RUN mkdir -p /root/.plaud

EXPOSE 8787
CMD ["node", "index.js"]
