FROM node:22-trixie-slim

WORKDIR /app/

COPY ./package.json ./yarn.lock ./

# --frozen-lockfile stops on a lockfile that does not cover package.json, but
# not on a `resolutions` entry the lockfile lacks. The integrity check does.
RUN yarn install --frozen-lockfile && yarn check --integrity

COPY . .

# Create the config file in the public directory where yarn dev server can serve it
RUN touch /app/public/config.json

COPY docker-entrypoint.sh /
RUN chmod +x /docker-entrypoint.sh

ENTRYPOINT ["/docker-entrypoint.sh"]

CMD ["yarn", "run", "dev", "--host", "0.0.0.0", "--port", "8080"]
