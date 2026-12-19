import Peer, { type DataConnection } from 'peerjs';
import {
  generateRoomCode,
  normalizeRoomCode,
  roomCodeToPeerId,
  type NetMessage,
  type NetRole,
} from './protocol';

export type ConnectionState =
  | 'idle'
  | 'opening'
  | 'waiting'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export interface PeerClientCallbacks {
  onStateChange: (state: ConnectionState, detail?: string) => void;
  onMessage: (msg: NetMessage) => void;
  onPingUpdate: (rttMs: number) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

/**
 * WebRTC P2P Room Client powered by PeerJS.
 * Runs 100% client-side (zero custom server needed — works natively on GitHub Pages!).
 */
export class PeerClient {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private callbacks: PeerClientCallbacks;
  private pingTimer: number | null = null;
  private connectTimeout: number | null = null;

  role: NetRole | null = null;
  roomCode = '';
  state: ConnectionState = 'idle';

  constructor(callbacks: PeerClientCallbacks) {
    this.callbacks = callbacks;
  }

  private setState(next: ConnectionState, detail?: string): void {
    this.state = next;
    this.callbacks.onStateChange(next, detail);
  }

  createRoom(customCode?: string): string {
    this.disconnect();
    const code = customCode ? normalizeRoomCode(customCode) : generateRoomCode(6);
    this.role = 'host';
    this.roomCode = code;
    this.setState('opening', 'シグナリングサーバーへ接続中...');

    const peerId = roomCodeToPeerId(code);
    const peer = new Peer(peerId, {
      debug: 0,
      config: RTC_CONFIG,
    });
    this.peer = peer;

    peer.on('open', () => {
      if (this.peer !== peer) return;
      this.setState('waiting', `ルーム ${code} を作成しました。相手の参加を待っています...`);
    });

    peer.on('connection', (incoming) => {
      if (this.peer !== peer) return;
      // Reject a second guest if already paired
      if (this.conn && this.conn.open) {
        incoming.close();
        return;
      }
      this.attachConnection(incoming);
    });

    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      const errType = (err as { type?: string }).type ?? '';
      if (errType === 'unavailable-id') {
        this.setState('error', `ルームID "${code}" は既に使用中です。別のIDで作り直してください。`);
      } else if (errType === 'network' || errType === 'server-error') {
        this.setState('error', 'シグナリングサーバーへの接続に失敗しました。通信環境をご確認ください。');
      } else {
        this.setState('error', `通信エラー: ${err.message || errType || '不明なエラー'}`);
      }
    });

    peer.on('disconnected', () => {
      if (this.peer !== peer) return;
      if (this.state === 'waiting') {
        peer.reconnect();
      }
    });

    return code;
  }

  joinRoom(rawCode: string): void {
    const code = normalizeRoomCode(rawCode);
    if (code.length < 3) {
      this.setState('error', 'ルームID（3文字以上）を入力してください。');
      return;
    }

    this.disconnect();
    this.role = 'guest';
    this.roomCode = code;
    this.setState('connecting', `ルーム ${code} へ接続中...`);

    const peer = new Peer({
      debug: 0,
      config: RTC_CONFIG,
    });
    this.peer = peer;

    // Timeout guard in case strict NAT blocks WebRTC ICE handshake
    this.connectTimeout = window.setTimeout(() => {
      if (this.state === 'connecting' || this.state === 'opening') {
        this.setState(
          'error',
          '接続がタイムアウトしました。ルームIDの間違い、またはNAT/ファイアウォールによりP2P接続がブロックされた可能性があります。',
        );
        this.cleanupPeer();
      }
    }, 15000);

    peer.on('open', () => {
      if (this.peer !== peer) return;
      const targetId = roomCodeToPeerId(code);
      const conn = peer.connect(targetId, {
        reliable: true,
        serialization: 'json',
      });
      this.attachConnection(conn);
    });

    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      const errType = (err as { type?: string }).type ?? '';
      if (errType === 'peer-unavailable') {
        this.setState('error', `ルーム "${code}" が見つかりません。ホスト側のIDを確認してください。`);
      } else if (errType === 'network' || errType === 'server-error') {
        this.setState('error', 'シグナリングサーバーへの接続に失敗しました。');
      } else {
        this.setState('error', `接続エラー: ${err.message || errType || '不明なエラー'}`);
      }
      this.clearConnectTimeout();
    });
  }

  private attachConnection(conn: DataConnection): void {
    this.conn = conn;

    conn.on('open', () => {
      if (this.conn !== conn) return;
      this.clearConnectTimeout();
      this.setState('connected', '対戦相手と P2P 接続しました！');
      this.startPingLoop();
    });

    conn.on('data', (raw) => {
      if (this.conn !== conn) return;
      if (!raw || typeof raw !== 'object' || !('type' in raw)) return;
      const msg = raw as NetMessage;

      if (msg.type === 'ping') {
        this.send({ type: 'pong', t: msg.t });
        return;
      }
      if (msg.type === 'pong') {
        const rtt = Math.max(1, Math.round(performance.now() - msg.t));
        this.callbacks.onPingUpdate(rtt);
        return;
      }

      this.callbacks.onMessage(msg);
    });

    conn.on('close', () => {
      if (this.conn !== conn) return;
      this.stopPingLoop();
      this.clearConnectTimeout();
      this.conn = null;
      this.setState('disconnected', '相手との接続が切断されました。');
    });

    conn.on('error', (err) => {
      if (this.conn !== conn) return;
      this.stopPingLoop();
      this.clearConnectTimeout();
      this.setState('error', `データ通信エラー: ${err.message || '接続が途切れました'}`);
    });
  }

  send(msg: NetMessage): boolean {
    if (!this.conn || !this.conn.open) return false;
    try {
      this.conn.send(msg);
      return true;
    } catch {
      return false;
    }
  }

  isConnected(): boolean {
    return Boolean(this.conn && this.conn.open);
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.send({ type: 'ping', t: performance.now() });
    this.pingTimer = window.setInterval(() => {
      if (this.conn && this.conn.open) {
        this.send({ type: 'ping', t: performance.now() });
      }
    }, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearConnectTimeout(): void {
    if (this.connectTimeout !== null) {
      window.clearTimeout(this.connectTimeout);
      this.connectTimeout = null;
    }
  }

  private cleanupPeer(): void {
    this.stopPingLoop();
    this.clearConnectTimeout();
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }

  disconnect(): void {
    this.cleanupPeer();
    this.role = null;
    this.roomCode = '';
    if (this.state !== 'idle') {
      this.setState('idle');
    }
  }
}
