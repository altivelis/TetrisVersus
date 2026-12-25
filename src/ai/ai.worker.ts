import { findBestMove, type SearchPlan, type SearchRequest } from './beamSearch';
import {
  findBestPuyoMove,
  type PuyoPlacementPlan,
  type PuyoSearchRequest,
} from '../puyo/ai/puyoSearch';

export type WorkerInboundMessage =
  | { type: 'think'; payload: SearchRequest }
  | { type: 'think_puyo'; payload: PuyoSearchRequest };

export type WorkerOutboundMessage =
  | { type: 'plan'; payload: SearchPlan }
  | { type: 'puyo_plan'; payload: PuyoPlacementPlan };

self.onmessage = (e: MessageEvent<WorkerInboundMessage>) => {
  if (e.data.type === 'think') {
    const plan = findBestMove(e.data.payload);
    const msg: WorkerOutboundMessage = { type: 'plan', payload: plan };
    self.postMessage(msg);
  } else if (e.data.type === 'think_puyo') {
    const plan = findBestPuyoMove(e.data.payload);
    const msg: WorkerOutboundMessage = { type: 'puyo_plan', payload: plan };
    self.postMessage(msg);
  }
};
