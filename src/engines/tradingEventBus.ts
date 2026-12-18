import EventEmitter from 'eventemitter3';
import { v4 as uuidv4 } from 'uuid';
import type { TradingBusEvent, TradingBusTopic } from '../types/exchange';

class KStockTradingEventBus {
  private emitter = new EventEmitter<{ event: (ev: TradingBusEvent) => void }>();
  private channel: BroadcastChannel | null = null;
  private recentEvents: TradingBusEvent[] = [];

  constructor() {
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel('kstock-p2p-sync');
      this.channel.onmessage = (msg: MessageEvent<TradingBusEvent>) => {
        if (msg.data && msg.data.id) {
          this.recordAndNotify(msg.data, false);
        }
      };
    }
  }

  publish(topic: TradingBusTopic, symbol: string, message: string, payload: Record<string, unknown>) {
    const event: TradingBusEvent = {
      id: `evt-${uuidv4().slice(0, 10)}`,
      topic,
      symbol,
      message,
      payload,
      timestamp: new Date().toISOString(),
    };
    this.recordAndNotify(event, true);
    return event;
  }

  subscribe(listener: (ev: TradingBusEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => {
      this.emitter.off('event', listener);
    };
  }

  getRecentEvents(): TradingBusEvent[] {
    return this.recentEvents;
  }

  private recordAndNotify(event: TradingBusEvent, broadcast: boolean) {
    if (this.recentEvents.some((e) => e.id === event.id)) return;
    this.recentEvents = [event, ...this.recentEvents].slice(0, 40);
    this.emitter.emit('event', event);
    if (broadcast && this.channel) {
      try {
        this.channel.postMessage(event);
      } catch {
        // Ignore cross-tab serialization notices
      }
    }
  }
}

export const tradingEventBus = new KStockTradingEventBus();
