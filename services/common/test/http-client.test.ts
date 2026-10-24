import { UpstreamError } from '../src/errors';
import { callService } from '../src/http-client';

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('callService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('retries 5xx responses and returns the eventual success', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(503, {}))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    global.fetch = fetchMock;

    const response = await callService<{ ok: boolean }>(
      'http://auth:3000/internal/validate',
      {},
      { backoffMs: 1 },
    );

    expect(response).toEqual({ status: 200, body: { ok: true } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns 4xx to the caller without retrying', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse(401, { error: 'nope' }));
    global.fetch = fetchMock;

    const response = await callService('http://auth:3000/internal/validate', {}, { backoffMs: 1 });

    expect(response.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('treats an empty 202 body as success, not as a transport failure', async () => {
    const fetchMock = jest.fn().mockResolvedValue(new Response(null, { status: 202 }));
    global.fetch = fetchMock;

    const response = await callService('http://notifications:3000/internal/notify', {
      method: 'POST',
    });

    expect(response).toEqual({ status: 202, body: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry POST by default, so a retry cannot duplicate a side effect', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse(503, {}));
    global.fetch = fetchMock;

    await expect(
      callService(
        'http://notifications:3000/internal/notify',
        { method: 'POST' },
        { backoffMs: 1 },
      ),
    ).rejects.toBeInstanceOf(UpstreamError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws UpstreamError once retries are exhausted', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(
      callService('http://auth:3000/internal/validate', {}, { retries: 1, backoffMs: 1 }),
    ).rejects.toBeInstanceOf(UpstreamError);
  });
});
