# Cooldown as a self-contained web server. The app, its libraries, fonts and the face model all come
# from this image, so it also runs on a computer with no internet.
#
#   docker build -t cooldown .
#   docker run -d --name cooldown -p 8080:8080 cooldown
#   open http://localhost:8080 in Chrome
#
# Or straight from GitHub, with no clone:
#   docker build -t cooldown https://github.com/Shaik-Althaf-Techazsure/cooldown.git#main

# 1. Fetch the third-party files and point the page at them. The result is plain files, so this stage
#    runs on the build machine's own platform even when building the image for another one.
FROM --platform=$BUILDPLATFORM python:3-alpine AS bundle
RUN apk add --no-cache curl
WORKDIR /src
COPY scripts/vendor.sh scripts/localize.py scripts/
RUN sh scripts/vendor.sh
COPY index.html manifest.webmanifest sw.js ./
COPY css css/
COPY js js/
COPY icons icons/
RUN mkdir /site \
 && cp -r index.html manifest.webmanifest sw.js css js icons vendor /site/ \
 && python3 scripts/localize.py /site

# 2. Serve them with nginx, running as a non-root user.
FROM nginxinc/nginx-unprivileged:stable-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=bundle /site /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
LABEL org.opencontainers.image.title="Cooldown" \
      org.opencontainers.image.description="On-device player-health coach for mobile gamers (iQOO Builders Cup, Healthtech track)" \
      org.opencontainers.image.source="https://github.com/Shaik-Althaf-Techazsure/cooldown"
