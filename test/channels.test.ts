import { describe, expect, it } from "vitest";
import { TransientChannelSession, type ChannelEvent } from "../src/index.ts";
import { readFromSupplier, type Port, type Session } from "./fixtures/transient-channel-contract.ts";

class TestPort implements Port {
  outgoing: ChannelEvent[] = [];
  listener?: (event: ChannelEvent) => void;
  ended?: () => void;
  openChannel(route: Parameters<Port["openChannel"]>[0]) { this.outgoing.push({ ...route, type: "open" }); }
  sendChannelData(channel: string, data: Uint8Array) { this.outgoing.push({ type: "data", channel, data }); }
  closeChannel(channel: string, reason?: string) { this.outgoing.push({ type: "close", channel, reason }); }
  onChannel(listener: (event: ChannelEvent) => void) {
    this.listener = listener;
    return () => { this.listener = undefined; };
  }
  onSessionEnd(listener: () => void) {
    this.ended = listener;
    return () => { this.ended = undefined; };
  }
  latestChannel() { return [...this.outgoing].reverse().find(item => item.type === "open")!.channel; }
  deliver(channel: string, data: Uint8Array) { this.listener?.({ channel, data, type: "data" }); }
  peerClose(channel: string) { this.listener?.({ channel, type: "close", reason: "finished" }); }
}

const route = { share: "mounted", gladeId: "service" };
const bytes = Uint8Array.of(7);

describe("transient channel session", () => {
  it("uses the structural port and delivers frames only to their channel", async () => {
    const port = new TestPort();
    const session = new TransientChannelSession(port);
    const probe: Session = session;
    const call = readFromSupplier(probe, new AbortController().signal, bytes);
    const request = port.latestChannel();
    const stream = session.open(route);
    const receiver = stream.receive();
    const watch = port.latestChannel();
    expect(watch).not.toBe(request);
    port.deliver(watch, bytes);
    port.deliver(request, Uint8Array.of(2));
    await expect(receiver).resolves.toEqual(bytes);
    await expect(call).resolves.toEqual(Uint8Array.of(2));
    session.close();
    expect(port.listener).toBeUndefined();
    expect(port.ended).toBeUndefined();
  });

  it("fails aborts once and rejects a competing receive without ending the channel", async () => {
    const port = new TestPort();
    const session = new TransientChannelSession(port);
    const cancel = new AbortController();
    const channel = session.open(route, cancel.signal);
    const id = port.latestChannel();
    const pending = channel.receive();
    await expect(channel.receive()).rejects.toThrow(/already pending/);
    const rejected = expect(pending).rejects.toThrow(/cancelled/);
    cancel.abort(Error("cancelled"));
    await rejected;
    channel.close();
    expect(port.outgoing.filter(event => event.type === "close" && event.channel === id)).toHaveLength(1);
    expect(() => session.open(route, cancel.signal)).toThrow(/cancelled/);
    expect(port.outgoing.filter(event => event.type === "open")).toHaveLength(1);
    session.close();
  });

  it("drains data sent before peer close while retaining its admission and abort scope", async () => {
    const port = new TestPort();
    const session = new TransientChannelSession(port);
    const cancel = new AbortController();
    const draining = Array.from({ length: 32 }, (_, i) => {
      const channel = session.open(route, i === 0 ? cancel.signal : undefined);
      const id = port.latestChannel();
      port.deliver(id, bytes);
      port.peerClose(id);
      port.deliver(id, Uint8Array.of(99));
      return channel;
    });
    expect(() => session.open(route)).toThrow(/too many/i);
    cancel.abort();
    await expect(draining[0].receive()).rejects.toThrow();
    const next = session.open(route);
    const pending = next.receive();
    await expect(draining[1].receive()).resolves.toEqual(bytes);
    await expect(draining[1].receive()).rejects.toThrow("finished");
    const ended = expect(pending).rejects.toThrow(/ended/);
    port.ended?.();
    await ended;
    await expect(draining[2].receive()).rejects.toThrow(/ended/);
    expect(port.outgoing.filter(event => event.type === "close")).toHaveLength(0);
  });

  it("bounds queued and oversized frames without ending other channels", async () => {
    const port = new TestPort();
    const session = new TransientChannelSession(port);
    const overflowing = session.open(route);
    const id = port.latestChannel();
    const active = session.open(route);
    const pending = active.receive();
    for (let i = 0; i < 17; i++) port.deliver(id, bytes);
    await expect(overflowing.receive()).rejects.toThrow(/limit/);
    port.deliver(port.latestChannel(), bytes);
    await expect(pending).resolves.toEqual(bytes);
    const oversized = active.receive();
    port.deliver(port.latestChannel(), new Uint8Array(4 * 1024 * 1024 + 1));
    await expect(oversized).rejects.toThrow(/limit/);
    session.close();
  });
});
