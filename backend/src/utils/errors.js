export class ApiError extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details; }
}
export const badRequest = (m, d) => new ApiError(400, 'BAD_REQUEST', m, d);
export const unauthorized = (m = 'Authentication required') => new ApiError(401, 'UNAUTHORIZED', m);
export const forbidden = (m = 'You do not have permission for this action') => new ApiError(403, 'FORBIDDEN', m);
export const notFound = (m = 'Record not found') => new ApiError(404, 'NOT_FOUND', m);
export const conflict = (m, d) => new ApiError(409, 'CONFLICT', m, d);
export const unprocessable = (m, d) => new ApiError(422, 'BUSINESS_RULE', m, d);

/** Wrap async route handlers so rejections reach the error middleware. */
export const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
