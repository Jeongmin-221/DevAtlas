/**
 * 등록된 기기별 실시간 연결(SSE 등)을 추적하여,
 * 기기 인증 폐기 시 열려 있는 실시간 스트림을 즉시 종료한다.
 */
export class DeviceConnectionRegistry {
  private readonly connections = new Map<string, Set<() => void>>();

  public register(deviceId: string, closeFn: () => void): () => void {
    let set = this.connections.get(deviceId);
    if (!set) {
      set = new Set();
      this.connections.set(deviceId, set);
    }
    set.add(closeFn);
    return () => {
      const current = this.connections.get(deviceId);
      if (!current) return;
      current.delete(closeFn);
      if (current.size === 0) this.connections.delete(deviceId);
    };
  }

  public disconnectDevice(deviceId: string): number {
    const set = this.connections.get(deviceId);
    if (!set) return 0;
    const fns = [...set];
    this.connections.delete(deviceId);
    for (const fn of fns) {
      try {
        fn();
      } catch {
        // ignore close errors on already-ended streams
      }
    }
    return fns.length;
  }

  public disconnectAll(): void {
    for (const deviceId of [...this.connections.keys()]) {
      this.disconnectDevice(deviceId);
    }
  }
}
