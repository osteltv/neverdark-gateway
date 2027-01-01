# Local agent contract v1 for Jael

Neverdark Gateway implements this interface. Jael is a separate application.
Its client implementation and end-to-end acceptance are pending. A registered
key attributes traffic to a client. It does not attest to the calling binary.

## Connect without generating traffic at a provider

1. The operator opens Clients, chooses Jael, selects a budget and issues a
   dedicated client key. Keep the default for a new integration at USD 0.
   Never raise a budget to make a connection test pass. Copy the key once
   into the native client's OS credential store. Do not put it in a project,
   browser, URL, chat, command line, logs, traces or crash reports.
2. Obtain the running desktop address from Help → About. Use the actual
   http://127.0.0.1:<port> address. The port can change on restart. Ask the
   operator to confirm a changed address. Do not scan ports or reuse a key
   against another origin. Disable proxies and redirects. Never expose a
   listening port, use a tunnel or forward the key through a remote backend.
3. From the native process, on explicit Connect, call GET /v1/gateway/agent
   with Authorization: Bearer <client-key>. Use this header for every call.
   Omit cookies, query parameters, forwarding headers and x-api-key. Do not
   use the administrator password or a provider token. This call reads local
   state only, consumes a rate-limit slot and requires an enabled client key
   with available budget. A 402 for a zero budget is expected.
4. Require object = gateway.agent, version = 1, client = jael and
   chatCompletions = /v1/gateway/agent/chat/completions. Stop on a mismatch.
   Keep the approved origin fixed. The reply also contains streaming,
   requestsPerMinute, budgetUsd (number or "unlimited"), remainingUsd
   (number or null for unlimited) and models (id, source, priced).
   Remaining balance is informational. Concurrent reservations can block
   a request. Discovery does not prove upstream availability or send a test.

The optional inputs descriptor lists accepted fields, roles, content forms,
stream options and cancellation by disconnect. Ignore unknown descriptor
fields. Refresh discovery after a model or route change. Missing model
records prevent route dispatch. Never substitute another target on a 404.

## Send only on user action

POST /v1/gateway/agent/chat/completions as application/json. Replace the
model placeholder with the exact ID selected from discovery. Do not default
to the first result. Use an enabled route alias for configured routing and
failover, or provider/model for a particular enabled model. Never substitute
another selection automatically. An empty list requires operator setup.

```json
{
  "model": "<selected ID>",
  "messages": [{"role":"user","content":"<operator-approved prompt>"}],
  "stream": true,
  "max_tokens": 256
}
```

Messages are a nonempty array of system, user or assistant roles with
nonempty text content. A string or an array of nonempty
`{"type":"text","text":"hello"}` parts is accepted. Parts are concatenated
in order without inserting spaces. Supply only user-approved history.
Optional fields are stream (boolean, default false), a positive integer
max_tokens (also accepted as max_completion_tokens, never both),
temperature (0–2) and top_p (0–1). No attachments, client overrides,
hosted tools, automatic tool execution or background jobs. Model support
varies. Do not send project files or private context implicitly.

For JSON success, read id, object (chat.completion), created, model and
choices[0].message.content and finish_reason. The model is the resolved
upstream model. Keep the selected route for future requests. Read usage
only when supplied (prompt_tokens, completion_tokens, total_tokens).
Missing means unknown. Never derive charges from names or missing counts.

With stream enabled, stream_options.include_usage accepts a boolean.
The default is true. False suppresses the final usage chunk only. Gateway
accounting and budget checks remain active. Unreported usage stays unknown.

For streaming success parse text/event-stream as UTF-8 across read
boundaries. Parse each data field as JSON except the literal [DONE].
Append only choices[0].delta.content, treating it as inert text. A role
delta may come first. Track finish_reason, then accept an optional separate
usage chunk with empty choices. Require a finish reason and [DONE] for
normal termination. A length or content_filter finish is not a complete
answer. On an error frame or unexpected EOF, mark partial text incomplete
and stop. Close the connection to cancel. Cancellation cannot undo charges.

## Errors, accounting and disconnect

Inspect HTTP status before parsing streams. Gateway errors use
{"error":{"code":"...","type":"...","message":"..."}}. Handle non-JSON
network and proxy failures as connection failures. Never log raw bodies.

| Status | Client action |
| --- | --- |
| 400 / 413 / 415 | Correct input, size or media type. Do not drop fields and resend. |
| 401 | Stop and request an enabled key. Clear revoked credentials. |
| 402 | Stop. Check remaining budget, pricing, context bounds and outstanding holds. |
| 403 | Use a direct loopback connection and a dedicated client registration. |
| 404 | Refresh the catalog and ask for a new selection. |
| 429 | Wait for the next minute. Never rotate credentials to evade limits. |
| 5xx, disconnect or streamed error | Show failure, inspect Requests and provider usage before any manual retry. |

The key shares a per-minute limit across gateway APIs. USD 0 blocks all
requests. Positive budgets require known prices and safe context bounds for
billable targets. The gateway reserves possible spend across eligible targets
before dispatch. Missing usage can leave a hold in place. Do not treat an
unpriced model as free. Only the operator may explicitly choose unlimited.
The key is a gateway credential usable on other permitted APIs too. Keep it
private. Gateway request metadata follows local logging settings. Provider
requests still transmit the selected messages to the configured provider.

On disconnect, cancel outstanding work and delete the local credential.
Revoke the registration key in Clients. On rotation replace the old value
only after explicit authorization. Recheck the handshake before sending.

## Regression coverage

Run `npm test -w server -- test/clients.test.ts`. The contract test drives
the real gateway on loopback against a disposable provider fixture. No Jael
binary or external provider account is involved.
