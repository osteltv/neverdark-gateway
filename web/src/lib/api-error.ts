export class ApiRequestError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code = 'request_failed') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
