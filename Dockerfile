FROM node:22-bookworm-slim

WORKDIR /app

# Native build tools and Git are required by some npm dependencies.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ git \
    && git config --global url."https://github.com/".insteadOf "ssh://git@github.com/" \
    && git config --global --add url."https://github.com/".insteadOf "git@github.com:" \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install --no-audit --no-fund \
    && npm install -g qrcode-terminal pm2

COPY . .

EXPOSE 3000

CMD ["npm", "start"]
