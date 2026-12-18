import { assign, createActor, setup } from 'xstate';
import type { WalletTransferStatus } from '../types/exchange';

export interface WalletTransferContext {
  transferId: string;
  senderUid: string;
  recipientEmail: string;
  amountKsh: number;
  attempts: number;
  errorMessage: string | null;
  history: WalletTransferStatus[];
}

export type WalletTransferEvent =
  | { type: 'PROCESS' }
  | { type: 'COMPLETE' }
  | { type: 'FAIL'; error: string }
  | { type: 'REVERSE' }
  | { type: 'RETRY' };

export const walletTransferMachine = setup({
  types: {
    context: {} as WalletTransferContext,
    events: {} as WalletTransferEvent,
    input: {} as {
      transferId: string;
      senderUid: string;
      recipientEmail: string;
      amountKsh: number;
    },
  },
}).createMachine({
  id: 'kstockWalletTransfer',
  initial: 'Pending',
  context: ({ input }) => ({
    transferId: input.transferId,
    senderUid: input.senderUid,
    recipientEmail: input.recipientEmail,
    amountKsh: input.amountKsh,
    attempts: 0,
    errorMessage: null,
    history: ['Pending'],
  }),
  states: {
    Pending: {
      on: {
        PROCESS: {
          target: 'Processing',
          actions: assign({
            attempts: ({ context }) => context.attempts + 1,
            history: ({ context }) => [...context.history, 'Processing'],
          }),
        },
        FAIL: {
          target: 'Failed',
          actions: assign({
            errorMessage: ({ event }) => event.error,
            history: ({ context }) => [...context.history, 'Failed'],
          }),
        },
      },
    },
    Processing: {
      on: {
        COMPLETE: {
          target: 'Completed',
          actions: assign({
            history: ({ context }) => [...context.history, 'Completed'],
          }),
        },
        FAIL: {
          target: 'Failed',
          actions: assign({
            errorMessage: ({ event }) => event.error,
            history: ({ context }) => [...context.history, 'Failed'],
          }),
        },
        REVERSE: {
          target: 'Reversed',
          actions: assign({
            history: ({ context }) => [...context.history, 'Reversed'],
          }),
        },
      },
    },
    Completed: {
      type: 'final',
    },
    Failed: {
      on: {
        RETRY: {
          target: 'Processing',
          actions: assign({
            attempts: ({ context }) => context.attempts + 1,
            errorMessage: null,
            history: ({ context }) => [...context.history, 'Processing'],
          }),
        },
        REVERSE: {
          target: 'Reversed',
          actions: assign({
            history: ({ context }) => [...context.history, 'Reversed'],
          }),
        },
      },
    },
    Reversed: {
      type: 'final',
    },
  },
});

export function startWalletTransferActor(input: {
  transferId: string;
  senderUid: string;
  recipientEmail: string;
  amountKsh: number;
}) {
  const actor = createActor(walletTransferMachine, { input });
  actor.start();
  return actor;
}

// Serialized, deduplicated background queue for simultaneous wallet transfers
const inFlightKeys = new Set<string>();
let queueTail: Promise<unknown> = Promise.resolve();

export async function enqueueWalletTransferJob<T>(
  idempotencyKey: string,
  task: () => Promise<T>,
): Promise<T> {
  if (inFlightKeys.has(idempotencyKey)) {
    throw new Error('Duplicate wallet transfer job ignored.');
  }
  inFlightKeys.add(idempotencyKey);

  const run = queueTail.then(async () => {
    try {
      return await task();
    } finally {
      inFlightKeys.delete(idempotencyKey);
    }
  });

  // Keep queueTail alive even if an individual job rejects
  queueTail = run.catch(() => undefined);
  return run;
}
