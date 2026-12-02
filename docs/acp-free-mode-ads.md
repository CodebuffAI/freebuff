# Free-mode ads over ACP — proposal

Status: **proposal only**, nothing here is implemented. `freebuff --acp` serves
no ads today; this note is the answer to "where do ads go in a headless ACP
host" (Issue #947) for maintainers to accept, change or reject.

## Why it comes up

Free mode is ad-supported, and the TUI is where that is paid back: `useGravityAd`
auctions an ad for the dock and the end-of-answer slots, and reports the
impression when the card is actually drawn. `--acp` has no renderer, so the hook
never runs: no auction, no ad served, nothing counted. An ACP host that drives
free mode therefore produces no ad exposure at all.

That is not a protocol bug — it is a product gap. Issue #947 (headless/print
mode for third-party orchestrators) names exactly this: a headless surface needs
an answer for where ads go.

## ACP v1 constraints

- `session/update` is a closed union of `sessionUpdate` values. An unknown value
  is not an extension point: strict clients (T3 Code, Zed) parse against the
  schema, so a new `sessionUpdate` kind is a compatibility risk.
- `_meta` is the protocol's extension point on every object — `session/new`,
  every `session/update`, the `session/prompt` response and tool calls. Clients
  MUST NOT assume anything about its values, and ignore keys they do not know.
- `agent_message_chunk` is conversation content. It renders as the agent's
  answer and, in hosts that keep the session, can feed back into the model's
  context on the next turn. Ads must never go there.

## Proposal (minimal, additive)

1. Auction at most once per completed turn (or a longer interval) with the
   existing `buildAdAuctionRequest({ surface: 'cli_chat' })`, and without chat
   history — a headless session has no transcript to target on.
2. Deliver the auction result as metadata on the `session/prompt` **response**
   for that turn, never as content:

   ```json
   {
     "jsonrpc": "2.0",
     "id": 7,
     "result": {
       "stopReason": "end_turn",
       "_meta": {
         "freebuff": {
           "ad": {
             "title": "…",
             "body": "…",
             "cta": "…",
             "url": "https://…",
             "impUrl": "https://…",
             "placementId": "…",
             "provider": "gravity"
           }
         }
       }
     }
   }
   ```

3. Hosts that understand `_meta.freebuff.ad` may render it (status line,
   footer) and report the impression through the existing endpoint. Hosts that
   ignore `_meta` see exactly today's behaviour — no error, no extra update.
   The CLI never counts an impression it cannot see.
4. Opt in per host: only when the client sent `_meta.freebuff.ads = true` in
   `session/new` (or the process runs with `FREEBUFF_ACP_ADS=1`). Serving an ad
   nobody can draw is not an impression.
5. An auction failure, timeout or no-fill simply omits `_meta`. Ads must never
   block, delay or fail a turn.

## Why not a notification

A `session/update` with a new `sessionUpdate` value would be the natural
"ad served" event, but it breaks the closed union above. (ACP v1 does define
`notice`, but it is fire-and-forget and only allowed when the client
advertises `session.notices`; an ad needs a reliable, host-rendered payload.)
The prompt response already exists once per turn and already carries `_meta`,
so no new method and no new update type are needed.

## Refusals are not ads

`third_party_client_warning` is an account-level refusal (a strike), not an ad
payload. It stays on the refusal path that already exists: a readable
`agent_message_chunk` plus `stopReason: "refusal"` (`formatFreebuffAcpError`),
never `_meta`, so hosts cannot mistake a strike for a renderable ad.

## Decision needed

Whether a headless surface should serve ads at all, and whether a host-rendered
ad counts as an impression. Until that is answered, `--acp` intentionally serves
none.
