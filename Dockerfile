FROM node:24-bookworm-slim
WORKDIR /usr/src/app
COPY . .
RUN node scripts/build-worker.mjs
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 HUB_DATA_DIR=/app/data
EXPOSE 8080
CMD ["node", "server.mjs"]
