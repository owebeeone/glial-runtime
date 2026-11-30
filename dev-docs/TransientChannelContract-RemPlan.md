# Transient channel contract remediation

| Findings | Disposition | Closure |
|---|---|---|
| Consistency P2-1, Safety P2-2 | Count peer-closed undrained inboxes and retain cancellation until release. | Exhaust the channel bound with undrained peer-closed inboxes, abort one, then end the session and prove no stale data can be drained. |
| Consistency P2-2, Safety P2-1 | Reject overlapping connect, retire the active socket before replacement, ignore stale callbacks. | Try B while A is open, close A, then inject late callbacks from A while B operates. |
| Consistency P2-3 and Safety P2-1 greeting case | Reject pending connection and Hello promises at socket end. | Close A before Welcome and verify only B's live Welcome resolves its own greeting. |
| Safety P2-3 | Runtime-check channel fields at Glade dispatch. Drop malformed input. | Deliver missing and wrongly typed fields, then successfully deliver a valid event. |
| Safety P2-4 | Preflight encoded 16 MiB limit before WebSocket send. | Reject a payload at the raw limit when framing overhead exceeds it, then send on an independent channel. |
| Consistency P3 | Document the mounted local route's empty-key requirement. | Read the revised route lifecycle. |
