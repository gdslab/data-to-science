FROM node:22-trixie-slim AS build-stage

# Accept build arguments
ARG VITE_STAC_ENABLED

# Set environment variables so Vite can use them during build
ENV VITE_STAC_ENABLED=$VITE_STAC_ENABLED

WORKDIR /app/

COPY ./package.json ./yarn.lock ./

# --frozen-lockfile stops on a lockfile that does not cover package.json, but
# not on a `resolutions` entry the lockfile lacks. The integrity check does.
RUN yarn install --frozen-lockfile && yarn check --integrity

COPY . .

RUN yarn build

FROM nginxinc/nginx-unprivileged:latest

WORKDIR /etc/nginx

COPY --from=build-stage /app/dist /usr/share/nginx/html
# The page as built, outside the web root. docker-entrypoint.sh writes
# index.html from it when the container starts.
COPY --from=build-stage /app/dist/index.html /usr/share/nginx/index.built.html

COPY docker-entrypoint.sh /
COPY ./frontend.nginx.conf ./conf.d/default.conf

USER root

RUN touch /usr/share/nginx/html/config.json
RUN chown 101:101 /usr/share/nginx/html/config.json /usr/share/nginx/html/index.html
RUN chmod +x /docker-entrypoint.sh

USER 101

ENTRYPOINT ["/docker-entrypoint.sh"]

CMD ["nginx", "-g", "daemon off;"]
