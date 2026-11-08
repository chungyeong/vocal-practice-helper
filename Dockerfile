# syntax=docker/dockerfile:1@sha256:4edf897a3ffa55b89f906fc8cc78afdb3f1834cc9c7083565e611a8a7d5fe99e

FROM node:26-bookworm-slim@sha256:add5c17c14752c54d2f3d519ec46a3815684d41c33f198bcb09fb998f7dcbf68 AS builder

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

FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03 AS runtime

ARG VCS_REF
LABEL org.opencontainers.image.revision="${VCS_REF}"

COPY --from=builder /app/dist/ /usr/share/nginx/html/
COPY docker/nginx.conf /etc/nginx/nginx.conf

USER 101:101
EXPOSE 8080
