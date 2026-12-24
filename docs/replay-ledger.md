# How a resident remembers finished jobs

A resident must not run the same job id twice. `replay-ledger-mode` in its config decides how it remembers ids.

| | `durable` (default) | `ephemeral-memory` |
|---|---|---|
| Where | the state file (`state-file`) | memory only, nothing is written |
| What | job id, status, SHA-256 of the request | job id, status |
| How long | without an end | `replay-ttl-ms` after the job ended (default 300000, 5 minutes) |
| Limit | `max-receipts` | `replay-max-entries` (default 10000); above it, new work gets `507` |
| Same id, same request | `409` | `409` |
| Same id, other request | `422` | `409`, because there is no hash to compare with |

`ephemeral-memory` is meant for requests that hold personal text. A hash without a secret can be matched against a guessed text, so this mode keeps none.

```json
{"replay-ledger-mode": "ephemeral-memory", "poi-receipts?": false}
```

The resident does not start in this mode

- without `"poi-receipts?": false`: usage receipts name the job and stay on disk;
- while the state file, its temporary copies or usage receipts of an earlier run lie next to it. It names them and leaves them alone. Archive or remove them yourself.

`GET /health` shows the mode as `replay-ledger`.

## What this mode does not do

- **It forgets on restart.** A repeat after a restart, or after `replay-ttl-ms`, runs again. Clients must not retry an id later than that.
- It covers `/execute/` and the compatibility port. The queued jobs under `/jobs/` keep their own records.
- It says nothing about the model server's own log and cache or the cloud route in front of the gateway. For the gateway, see below. The service may not be described as "keeps nothing" on the strength of this setting alone.
- Memory can still be read by an administrator of the node, or reach the disk through swap.

## Job ids at the gateway

By default the gateway passes a caller's `x-murakumo-job-id` to the node and returns the id with every answer, so a caller can repeat a request safely. The same id then stands in the caller's logs, the cloud route and the node.

With `"private-job-ids?": true` in the gateway config the gateway draws a random id for each request and tells it only to the node. The answer and its errors carry no id. A request that brings its own id gets `400` and does not run, because the gateway could not keep the promise not to run it twice. `GET /health` shows the setting as `private-job-ids`.

After a broken connection the caller cannot find out whether the request ran. The setting covers `/v1/chat/completions` and `/v1/images/generations`, not `/jobs/`, where the caller names the job.
