FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm install --omit=dev
COPY server.js auth.js ./
COPY database ./database
EXPOSE 3000
CMD ["node", "server.js"]
