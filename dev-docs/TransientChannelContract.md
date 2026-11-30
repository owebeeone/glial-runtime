# Glial transient channels

Status: design cleared for implementation. See TransientChannelContract-Verdict.md. Applies to the existing Glade TypeScript client and
Glial source packages. The published contracts and the Glade wire stay fixed.

## Problem and scope

The Gyldan viewer needs to open concurrent request and watch channels on one
direct browser WebSocket. The local-channel Glade node and Rust client already
implement the frozen Taut ChannelOpen, ChannelData and ChannelClose frames. The
TypeScript client decodes frames and owns the browser socket and session, but
currently drops those three frame types. Glial has an injected operation port
for replication. The operation port has different retention and delivery
semantics from these transient channels.

The Glade TypeScript client is the wire adapter. It must add an onChannel
listener, wire-format send methods matching the three frame types, and an
onSessionEnd notification. A call to openChannel sends a frame. Provider
acceptance is application data. Channel events MUST be ordered as received.
A client MUST reject a second connect while it owns an opening or open
socket. Explicit close retires that socket before exposing another
connection. Messages and lifecycle notifications from a retired socket
MUST be ignored. onSessionEnd MUST fire once when a live socket ends.
The pending connection attempt and greetings MUST reject if their socket
closes before completion. Existing onDrop listeners keep their deliberate-close
exclusion. Browser client consumers use the existing connect and hello methods.

The adapter MUST check the channel event field types before dispatch. Required
strings and byte arrays must be present, and optional values must match their
declared type or be absent. It drops a malformed frame without dispatching it.
Outgoing channel frames MUST satisfy the existing 16 MiB encoded Glade frame
limit before writing. An oversized send throws locally, allowing Glial to
close the affected channel. Route-specific node limits still apply.

Glial consumes the compilation-checked structural contract in
test/fixtures/transient-channel-contract.ts. Glial owns channel IDs,
demultiplexing, bounded buffering, receive waiters, and cleanup. The
application owns encoding, authentication, command correlation and retries.
No application operation is replayed on reconnection. The client supplied to
TransientChannelSession is a connected, greeted client, and the session wraps
it for that connection only. Its close releases the channels and detaches its
two observers. The outer owner closes the socket.

## Lifecycle and limits

- Each open gets a fresh random channel ID. A route contains share, Glade ID,
  and optional binary key. Gyldan omits the key because its mounted local
  route accepts an absent or empty key. Open installs the route before sending
  the frame.
- A per-channel AbortSignal covers the full lifetime. A pre-aborted open
  MUST send nothing. A later abort, local close, or queue overrun rejects the
  reader and sends one best-effort close. Local send/open failure cleans
  up the channel. A remote Close discards the route immediately, rejects a
  pending receiver, and permits earlier queued frames to be drained in order.
- Bounded inbound state uses at most 32 channels including peer-closed channels
  with undrained data, with up to 16 queued frames and 4 MiB queued bytes per
  channel. A peer-closed route ignores further inbound frames. Its retained
  state consumes one slot until the last queued frame is taken or the channel
  is disposed. The lifetime signal and session teardown can still dispose it. An oversized incoming frame or
  overflow terminates the affected channel. A channel supports at most one
  pending receive. Receiver misuse fails that call and leaves the channel
  usable. An open error or one bad channel does not close other channels.
- Link end or session close rejects all pending receives and discards all
  buffers. Late or untracked frames have no consumer. Beginning a new Glial
  channel session after a reconnect requires an explicit construction after
  greeting. Existing applications opt into the new API.
- The provisional API includes no new package dependency or declaration
  registry, provider API, wire fields, application framing, or origin policy.

## Verification

1. Type-check the structural port against the concrete Glade TypeScript
   client. Exercise independent consumer channels and cancellation, peer
   close, connection loss, greeting rejection, stale socket callbacks, and backpressure
   including after peer close in focused tests.
2. Feed frozen CBOR messages through the existing client dispatch and verify
   actual outgoing wire frames. Check malformed inbound shapes and the encoded
   outbound size limit, including a payload that fits until framing overhead
   is added. Check existing client and Glial tests.
3. In the viewer workspace, use the real pinned local-channel node and a real
   Gyldan supplier. A disposable fixture should prove request and watch
   traffic, scope checks, and write outcomes. The browser host launch and
   upstream source pins remain separate integration steps.
