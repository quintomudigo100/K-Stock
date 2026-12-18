import { assign, createActor, setup } from 'xstate';
import type { OrderSide, OrderType, TradeSettlementState } from '../types/exchange';

export interface TradeLifecycleContext {
  tradeId: string;
  symbol: string;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  balanceUpdated: boolean;
  errorMessage: string | null;
  retryCount: number;
  history: TradeSettlementState[];
}

export type TradeLifecycleEvent =
  | { type: 'VALIDATE' }
  | { type: 'LOCK_ASSETS' }
  | { type: 'MATCH' }
  | { type: 'EXECUTE' }
  | { type: 'SETTLE' }
  | { type: 'MARK_BALANCE_UPDATED' }
  | { type: 'COMPLETE' }
  | { type: 'FAIL'; error: string }
  | { type: 'DO_ROLLBACK' }
  | { type: 'DO_RETRY' };

export const tradeExecutionMachine = setup({
  types: {
    context: {} as TradeLifecycleContext,
    events: {} as TradeLifecycleEvent,
    input: {} as {
      tradeId: string;
      symbol: string;
      side: OrderSide;
      orderType: OrderType;
      quantity: number;
    },
  },
  guards: {
    hasUpdatedBalance: ({ context }) => context.balanceUpdated === true,
  },
}).createMachine({
  id: 'kstockTradeExecution',
  initial: 'CREATED',
  context: ({ input }) => ({
    tradeId: input.tradeId,
    symbol: input.symbol,
    side: input.side,
    orderType: input.orderType,
    quantity: input.quantity,
    balanceUpdated: false,
    errorMessage: null,
    retryCount: 0,
    history: ['CREATED'],
  }),
  states: {
    CREATED: {
      on: {
        VALIDATE: {
          target: 'VALIDATING',
          actions: assign({ history: ({ context }) => [...context.history, 'VALIDATING'] }),
        },
        FAIL: {
          target: 'FAILED',
          actions: assign({
            errorMessage: ({ event }) => event.error,
            history: ({ context }) => [...context.history, 'FAILED'],
          }),
        },
      },
    },
    VALIDATING: {
      on: {
        LOCK_ASSETS: {
          target: 'ASSET_LOCKED',
          actions: assign({ history: ({ context }) => [...context.history, 'ASSET_LOCKED'] }),
        },
        FAIL: {
          target: 'FAILED',
          actions: assign({
            errorMessage: ({ event }) => event.error,
            history: ({ context }) => [...context.history, 'FAILED'],
          }),
        },
      },
    },
    ASSET_LOCKED: {
      on: {
        MATCH: {
          target: 'MATCHING',
          actions: assign({ history: ({ context }) => [...context.history, 'MATCHING'] }),
        },
        FAIL: {
          target: 'FAILED',
          actions: assign({
            errorMessage: ({ event }) => event.error,
            history: ({ context }) => [...context.history, 'FAILED'],
          }),
        },
      },
    },
    MATCHING: {
      on: {
        EXECUTE: {
          target: 'EXECUTING',
          actions: assign({ history: ({ context }) => [...context.history, 'EXECUTING'] }),
        },
        FAIL: {
          target: 'FAILED',
          actions: assign({
            errorMessage: ({ event }) => event.error,
            history: ({ context }) => [...context.history, 'FAILED'],
          }),
        },
      },
    },
    EXECUTING: {
      on: {
        SETTLE: {
          target: 'SETTLING',
          actions: assign({ history: ({ context }) => [...context.history, 'SETTLING'] }),
        },
        FAIL: {
          target: 'FAILED',
          actions: assign({
            errorMessage: ({ event }) => event.error,
            history: ({ context }) => [...context.history, 'FAILED'],
          }),
        },
      },
    },
    SETTLING: {
      on: {
        MARK_BALANCE_UPDATED: {
          target: 'BALANCE_UPDATED',
          actions: assign({
            balanceUpdated: true,
            history: ({ context }) => [...context.history, 'BALANCE_UPDATED'],
          }),
        },
        FAIL: {
          target: 'FAILED',
          actions: assign({
            errorMessage: ({ event }) => event.error,
            history: ({ context }) => [...context.history, 'FAILED'],
          }),
        },
      },
    },
    BALANCE_UPDATED: {
      on: {
        COMPLETE: {
          target: 'COMPLETED',
          guard: 'hasUpdatedBalance',
          actions: assign({ history: ({ context }) => [...context.history, 'COMPLETED'] }),
        },
        FAIL: {
          target: 'FAILED',
          actions: assign({
            errorMessage: ({ event }) => event.error,
            history: ({ context }) => [...context.history, 'FAILED'],
          }),
        },
      },
    },
    COMPLETED: {
      type: 'final',
    },
    FAILED: {
      on: {
        DO_ROLLBACK: {
          target: 'ROLLBACK',
          actions: assign({
            balanceUpdated: false,
            history: ({ context }) => [...context.history, 'ROLLBACK'],
          }),
        },
      },
    },
    ROLLBACK: {
      on: {
        DO_RETRY: {
          target: 'RETRY',
          actions: assign({
            retryCount: ({ context }) => context.retryCount + 1,
            history: ({ context }) => [...context.history, 'RETRY'],
          }),
        },
      },
    },
    RETRY: {
      on: {
        VALIDATE: {
          target: 'VALIDATING',
          actions: assign({
            errorMessage: null,
            history: ({ context }) => [...context.history, 'VALIDATING'],
          }),
        },
      },
    },
  },
});

export function startTradeLifecycleActor(input: {
  tradeId: string;
  symbol: string;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
}) {
  const actor = createActor(tradeExecutionMachine, { input });
  actor.start();
  return actor;
}
