FROM node:22-bookworm-slim

WORKDIR /app

# Native build tools, Git, and trusted CA certificates are required by npm dependencies.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates python3 make g++ git \
    && update-ca-certificates \
    && git config --global url."https://github.com/".insteadOf "ssh://git@github.com/" \
    && git config --global --add url."https://github.com/".insteadOf "git@github.com:" \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install --no-audit --no-fund \
    && npm install -g qrcode-terminal pm2

COPY . .

EXPOSE 3000

CMD ["npm", "start"]
