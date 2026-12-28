# NEXIRA AI operational observability (SEC-003-06)

## Scope

This package exposes operational metrics for both 1vAI and Quick Battle. The 1vAI metrics are owned by SEC-003; Quick Battle worker and lifecycle metrics are owned by SEC-004.

The backend exposes Prometheus text format at `GET /metrics`. The endpoint requires the exact `Authorization: Bearer <token>` header and fails closed when `METRICS_BEARER_TOKEN` is missing or incorrect. Configure a high-entropy token in deployment secret storage; never commit it or put it in a client build. Restrict network access to the metrics endpoint to the monitoring network as a second control.

## Metrics

- `nexira_ai_provider_requests_total`: provider calls by fixed component and success/error outcome.
- `nexira_ai_provider_request_duration_seconds`: provider-call latency histogram with fixed buckets.
- `nexira_ai_worker_last_poll_timestamp_seconds`: last worker polling-loop heartbeat.
- `nexira_ai_worker_poll_errors_total`: uncaught worker polling-loop errors.
- `nexira_quick_battle_lifecycle_events_total`: bounded Quick Battle lifecycle counters (`match_voided`, `result_finalized`, `round_completed`).

Quick Battle uses fixed `mode=quick_battle` labels and five fixed worker components: `qb_question_generator`, `qb_round_publisher`, `qb_answer_judge`, `qb_round_finalizer`, and `qb_result_finalizer`. Generator and Judge provider calls are tracked for outcome and latency. No match, user, answer, question, locale, response text, provider error message, credential, or request content is used as a label.

Labels are deliberately bounded to the fixed mode values (`1vai`, `quick_battle`), fixed component names, success/error outcomes, and the three fixed lifecycle event names. No user, match, answer, question, locale, provider error message, credential, or request content is used as a metric label.

## Prometheus deployment

Mount `backend/observability/prometheus/prometheus.yml` as the Prometheus configuration and `backend/observability/prometheus/ai-alerts.yml` at the configured rules path. Mount the same high-entropy token into Prometheus at `/etc/prometheus/secrets/nexira-metrics-token` and set `METRICS_BEARER_TOKEN` on the backend using secret storage. The scrape target `backend:3000` assumes Prometheus and the backend share a private container network; change only the target address if the deployment topology differs. In the staging topology, the backend has no published host ports and is attached only to the private Docker network. The public Caddy virtual host explicitly returns HTTP 404 for the exact `/metrics` path before its catch-all reverse proxy; Prometheus must scrape `backend:3000` directly over the private network, not through Caddy. Keep the Bearer token requirement enabled as a second control. Do not expose Prometheus or the backend metrics route to the public internet.

Alert rules cover 1vAI provider errors, sustained p95 latency above eight seconds, stale worker heartbeats, and worker polling errors. Quick Battle rules additionally cover provider failures, stale worker heartbeats, polling errors, and technical void events. Route alerts to the operator's configured notification receiver in Alertmanager. The repository provides rules and scrape configuration; actual Prometheus/Alertmanager deployment, receiver credentials, and end-to-end notification delivery must be verified in the target environment before live operational acceptance.

## Operational response

1. Check whether the alert is component-specific and whether all backend instances are affected.
2. Inspect sanitized backend logs around the alert window; do not copy credentials or participant content into tickets.
3. Check provider status, backend network egress, configured model/base URL, and secret availability without exposing secret values.
4. For stale heartbeat alerts, check process health, worker startup, event-loop saturation, and PostgreSQL connectivity.
5. Do not disable bounded retries or convert technical failures into incorrect answers to silence alerts.
6. Record incident time, affected component, alert, mitigation, and recovery evidence.

## Evidence boundary

Automated tests validate metric recording and output shape. Backend CI validates build, tests, lint, and staging configuration. Neither proves that a live Prometheus server scraped this endpoint or that Alertmanager delivered a notification. Those checks require deployment credentials and a running monitoring stack.
