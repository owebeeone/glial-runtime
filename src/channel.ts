/** One transient channel route on a Glade session. */
export interface ChannelRoute {
  share: string;
  gladeId: string;
  key?: Uint8Array;
}

export type ChannelEvent =
  | ({ type: "open"; channel: string } & ChannelRoute)
  | { type: "data"; channel: string; data: Uint8Array }
  | { type: "close"; channel: string; reason?: string };

/** Implemented by a connected, greeted carrier. No concrete transport dependency. */
export interface TransientChannelPort {
  openChannel(route: ChannelRoute & { channel: string }): void;
  sendChannelData(channel: string, data: Uint8Array): void;
  closeChannel(channel: string, reason?: string): void;
  onChannel(listener: (event: ChannelEvent) => void): () => void;
  onSessionEnd(listener: () => void): () => void;
}

export interface TransientChannel {
  send(data: Uint8Array): void;
  receive(): Promise<Uint8Array>;
  close(): void;
}

const MAX_CHANNELS = 32;
const MAX_QUEUED_FRAMES = 16;
const MAX_QUEUED_BYTES = 4 * 1024 * 1024;
type Receiver = { resolve: (data: Uint8Array) => void; reject: (reason: unknown) => void };
type Inbox = {
  id: string;
  queue: Uint8Array[];
  bytes: number;
  receiver?: Receiver;
  terminal?: { reason: unknown };
  detachAbort: () => void;
};

/** Transient delivery on one connected Glade carrier. A new connection needs
 * a new session. The application interprets frames and chooses any retry. */
export class TransientChannelSession {
  private readonly inboxes = new Map<string, Inbox>();
  private readonly offChannel: () => void;
  private readonly offEnd: () => void;
  private ended = false;

  constructor(private readonly port: TransientChannelPort) {
    this.offChannel = port.onChannel(event => this.notify(event));
    this.offEnd = port.onSessionEnd(() => this.finish(new Error("Glade session ended"), false));
  }

  open(route: ChannelRoute, signal?: AbortSignal): TransientChannel {
    signal?.throwIfAborted();
    if (this.ended) throw new Error("Glade session ended");
    if (this.inboxes.size >= MAX_CHANNELS) throw new Error("Too many Glade channels");
    const id = crypto.randomUUID();
    const abort = () => this.dispose(inbox, signal?.reason, true);
    const inbox: Inbox = { id, queue: [], bytes: 0, detachAbort: () => signal?.removeEventListener("abort", abort) };
    this.inboxes.set(id, inbox);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      this.port.openChannel({ ...route, channel: id });
    } catch (error) {
      this.dispose(inbox, error, false);
      throw error;
    }
    return {
      send: data => {
        if (inbox.terminal) throw inbox.terminal.reason;
        try {
          this.port.sendChannelData(id, data);
        } catch (error) {
          this.dispose(inbox, error, true);
          throw error;
        }
      },
      receive: () => this.receive(inbox),
      close: () => this.dispose(inbox, new Error("Glade channel closed"), true),
    };
  }

  /** Dispose all local channels. The connection owner closes the carrier. */
  close(): void {
    this.finish(new Error("Glade session closed"), true);
  }

  private async receive(inbox: Inbox): Promise<Uint8Array> {
    const next = inbox.queue.shift();
    if (next) {
      inbox.bytes -= next.byteLength;
      if (inbox.terminal && inbox.queue.length === 0) this.release(inbox);
      return next;
    }
    if (inbox.terminal) throw inbox.terminal.reason;
    if (inbox.receiver) throw new Error("A Glade channel receive is already pending");
    return new Promise((resolve, reject) => { inbox.receiver = { resolve, reject }; });
  }

  private notify(event: ChannelEvent): void {
    const inbox = this.inboxes.get(event.channel);
    if (!inbox || inbox.terminal || event.type === "open") return;
    if (event.type === "close") {
      const reason = new Error(event.reason || "Glade channel was closed by its peer");
      if (inbox.queue.length === 0) this.dispose(inbox, reason, false);
      else inbox.terminal = { reason };
      return;
    }
    if (inbox.queue.length >= MAX_QUEUED_FRAMES || inbox.bytes + event.data.byteLength > MAX_QUEUED_BYTES) {
      this.dispose(inbox, new Error("Glade channel receive limit exceeded"), true);
      return;
    }
    if (inbox.receiver) {
      const receiver = inbox.receiver;
      inbox.receiver = undefined;
      receiver.resolve(event.data);
    } else {
      inbox.queue.push(event.data);
      inbox.bytes += event.data.byteLength;
    }
  }

  private release(inbox: Inbox): void {
    this.inboxes.delete(inbox.id);
    inbox.detachAbort();
  }

  private dispose(inbox: Inbox, reason: unknown, notifyPeer: boolean): void {
    if (!this.inboxes.has(inbox.id)) return;
    const wasOpen = !inbox.terminal;
    this.release(inbox);
    inbox.terminal = { reason };
    inbox.queue.length = 0;
    inbox.bytes = 0;
    inbox.receiver?.reject(reason);
    inbox.receiver = undefined;
    if (notifyPeer && wasOpen) {
      try { this.port.closeChannel(inbox.id); } catch { /* The carrier may already be closing. */ }
    }
  }

  private finish(reason: Error, notifyPeer: boolean): void {
    if (this.ended) return;
    this.ended = true;
    this.offChannel();
    this.offEnd();
    for (const inbox of this.inboxes.values()) this.dispose(inbox, reason, notifyPeer);
  }
}
