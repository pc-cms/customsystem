/** Keep TV RPC deadlines on browser builds that predate AbortSignal.timeout. */
export async function withTvTimeout<T>(ms: number, request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (typeof AbortSignal.timeout === "function") return request(AbortSignal.timeout(ms));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
