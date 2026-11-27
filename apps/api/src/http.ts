import { createServer } from 'node:http';

export type LogCode = 'health' | 'denied' | 'unexpected-error';
export type SafeLogger = (code: LogCode) => void;
export function safeLog(code: LogCode) {
  // Do not serialize request headers, URLs, payloads, validation errors, or exceptions.
  if (code === 'health' || code === 'denied' || code === 'unexpected-error') {
    process.stdout.write(JSON.stringify({ code }) + '\n');
  }
}

export function foundationServer(log: SafeLogger = safeLog) {
  return createServer((request, response) => {
    const status = request.method === 'GET' && request.url === '/api/health' ? 200 : 404;
    const body = status === 200 ? { status: 'ok', mode: 'local', ai: 'mock' } : { error: 'not-found' };
    request.resume();
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    response.end(JSON.stringify(body));
    log(status === 200 ? 'health' : 'denied');
  });
}
