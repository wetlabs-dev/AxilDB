# Preserve the deployed major, configuration and data layout. Check the exact
# entrypoint before replacing its single privilege-drop operation.
FROM postgres:19.0-alpine3.25@sha256:6b82e2d3451fb17269ec8993e3aaad8e02f8d729c8c207a0a3cb83a3e938b6b8
RUN set -eu; \
    entry=/usr/local/bin/docker-entrypoint.sh; \
    echo "8f8c9ccf8f7040f7d3493f4e0d3c402db9eecc1a32e03cef04da3e429f742c70  $entry" | sha256sum -c -; \
    apk upgrade --no-cache; \
    apk add --no-cache 'su-exec>=0.3-r0'; \
    sed -i 's/exec gosu postgres /exec su-exec postgres /' "$entry"; \
    grep -q 'exec su-exec postgres ' "$entry"; \
    ! grep -q gosu "$entry" || exit 1; \
    rm /usr/local/bin/gosu; \
    test "$(su-exec postgres id -u)" = 70; \
    test "$(su-exec postgres id -g)" = 70; \
    su-exec postgres postgres --version
