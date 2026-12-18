import {
  computeTradingFrame,
  type WorkerComputeRequest,
  type WorkerComputeResult,
} from '../workers/tradingProcessor.worker';

type ComputeInput = Omit<WorkerComputeRequest, 'requestId'>;

class TradingWorkerClient {
  private worker: Worker | null = null;
  private reqCounter = 0;
  private pending = new Map<number, (res: WorkerComputeResult) => void>();
  private latestResult: WorkerComputeResult | null = null;
  private isWorkerActive = false;

  private ensureWorker() {
    if (this.worker || typeof Worker === 'undefined') return;
    try {
      this.worker = new Worker(
        new URL('../workers/tradingProcessor.worker.ts', import.meta.url),
        { type: 'module' },
      );
      this.isWorkerActive = true;
      this.worker.onmessage = (event: MessageEvent<WorkerComputeResult>) => {
        const res = event.data;
        this.latestResult = res;
        const resolver = this.pending.get(res.requestId);
        if (resolver) {
          this.pending.delete(res.requestId);
          resolver(res);
        }
      };
      this.worker.onerror = () => {
        this.isWorkerActive = false;
      };
    } catch {
      this.worker = null;
      this.isWorkerActive = false;
    }
  }

  async compute(input: ComputeInput): Promise<WorkerComputeResult> {
    this.ensureWorker();
    const requestId = ++this.reqCounter;
    const payload: WorkerComputeRequest = { ...input, requestId };

    if (!this.worker || !this.isWorkerActive) {
      const syncRes = computeTradingFrame(payload);
      this.latestResult = syncRes;
      return syncRes;
    }

    return new Promise<WorkerComputeResult>((resolve) => {
      this.pending.set(requestId, resolve);
      this.worker!.postMessage(payload);
    });
  }

  getLatest(): WorkerComputeResult | null {
    return this.latestResult;
  }

  isRunningInBackgroundThread(): boolean {
    return this.isWorkerActive;
  }
}

export const tradingWorkerClient = new TradingWorkerClient();
