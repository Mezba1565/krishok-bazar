// Throw this from a route to send a clean JSON error, e.g. new HttpError(400, 'daily_limit', { left: 2 }).
export class HttpError extends Error {
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
