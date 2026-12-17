FROM alpine:3.25
RUN apk add --no-cache bash aws-cli curl
COPY --from=itzg/mc-monitor:1.22.0 /mc-monitor /usr/local/bin/mc-monitor
COPY --chmod=755 watchdog.sh /watchdog.sh
ENTRYPOINT ["/watchdog.sh"]
