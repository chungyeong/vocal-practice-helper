# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3 AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG VCS_REF
RUN test "${#VCS_REF}" -eq 40 \
    && case "${VCS_REF}" in *[!0-9a-f]*) exit 1 ;; *) exit 0 ;; esac
RUN npm test
RUN npm run benchmark:pitch
RUN npm run typecheck
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.30.0-alpine3.23@sha256:808f7846d21a9c94cf53833e8807a00a33fd0b65cc47fb05b79efe366c2d201f AS runtime

ARG VCS_REF
LABEL org.opencontainers.image.revision="${VCS_REF}"

COPY --from=builder /app/dist/ /usr/share/nginx/html/
COPY docker/nginx.conf /etc/nginx/nginx.conf

USER 101:101
EXPOSE 8080

