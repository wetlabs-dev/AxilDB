# Preserve the deployed major, configuration and data layout. Check the exact
# entrypoint before replacing its single privilege-drop operation.
FROM postgres:16.16-alpine3.25@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6
RUN set -eu; \
    entry=/usr/local/bin/docker-entrypoint.sh; \
    echo "48647812e68165e2943abe82a1a7cb8364d6e9f8b6b6aefc179868b66a327c46  $entry" | sha256sum -c -; \
    apk upgrade --no-cache; \
    apk add --no-cache 'su-exec>=0.3-r0'; \
    sed -i 's/exec gosu postgres /exec su-exec postgres /' "$entry"; \
    grep -q 'exec su-exec postgres ' "$entry"; \
    ! grep -q gosu "$entry" || exit 1; \
    rm /usr/local/bin/gosu; \
    test "$(su-exec postgres id -u)" = 70; \
    test "$(su-exec postgres id -g)" = 70; \
    su-exec postgres postgres --version
