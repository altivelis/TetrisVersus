import { findBestMove, type SearchPlan, type SearchRequest } from './beamSearch';

export type WorkerInboundMessage = {
  type: 'think';
  payload: SearchRequest;
};

export type WorkerOutboundMessage = {
  type: 'plan';
  payload: SearchPlan;
};

self.onmessage = (e: MessageEvent<WorkerInboundMessage>) => {
  if (e.data.type === 'think') {
    const plan = findBestMove(e.data.payload);
    const msg: WorkerOutboundMessage = {
      type: 'plan',
      payload: plan,
    };
    self.postMessage(msg);
  }
};
