FROM node:24-alpine
WORKDIR /opt/coderoom
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund && ln -s /opt/coderoom/node_modules /node_modules
ENV PATH="/node_modules/.bin:${PATH}"
