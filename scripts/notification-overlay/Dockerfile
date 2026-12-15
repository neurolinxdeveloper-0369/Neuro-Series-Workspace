# Build on the retained, already installed API image. Do not pull a mutable tag.
FROM sha256:87110bd9c7c8c42c38dd02242ac5fd656c5ea989649172d5d38ebd0732d5d510

ARG HOTFIX_REVISION
LABEL org.opencontainers.image.base.name="retained-local-neuro-series-api" \
      in.neurolinx.base.image.id="sha256:87110bd9c7c8c42c38dd02242ac5fd656c5ea989649172d5d38ebd0732d5d510" \
      org.opencontainers.image.revision="${HOTFIX_REVISION}" \
      in.neurolinx.hotfix.revision="${HOTFIX_REVISION}" \
      in.neurolinx.hotfix.scope="notifications-only"

COPY notification.controller.js /app/dist/modules/notifications/notification.controller.js
COPY relay-event.js /app/dist/modules/notifications/relay-event.js
COPY patch-runtime.cjs /tmp/neuro-notification-patch.cjs
RUN node /tmp/neuro-notification-patch.cjs /app && rm /tmp/neuro-notification-patch.cjs
