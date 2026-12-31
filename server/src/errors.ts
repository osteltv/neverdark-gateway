export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function openaiErrorPayload(error: ApiError | Error, fallbackStatus = 500) {
  const status = error instanceof ApiError ? error.status : fallbackStatus;
  const code = error instanceof ApiError ? error.code : 'upstream_error';
  return { status, body: { error: { message: error.message, type: code, code } } };
}
