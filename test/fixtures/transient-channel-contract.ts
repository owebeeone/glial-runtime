/** Compile-only consumer witness for the narrow, injected Glade channel port. */
export interface Route {
  share: string;
  gladeId: string;
  key?: Uint8Array;
}
export type ChannelEvent =
  | ({ type: "open"; channel: string } & Route)
  | { type: "data"; channel: string; data: Uint8Array }
  | { type: "close"; channel: string; reason?: string };

export interface Port {
  openChannel(route: Route & { channel: string }): void;
  sendChannelData(channel: string, data: Uint8Array): void;
  closeChannel(channel: string, reason?: string): void;
  onChannel(listener: (event: ChannelEvent) => void): () => void;
  onSessionEnd(listener: () => void): () => void;
}

export interface Channel {
  send(data: Uint8Array): void;
  receive(): Promise<Uint8Array>;
  close(): void;
}

export interface Session {
  open(route: Route, signal?: AbortSignal): Channel;
  close(): void;
}

export async function readFromSupplier(session: Session, signal: AbortSignal, request: Uint8Array) {
  const channel = session.open({ share: "test", gladeId: "api" }, signal);
  try {
    channel.send(request);
    return await channel.receive();
  } finally {
    channel.close();
  }
}
