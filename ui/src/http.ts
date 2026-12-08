export class HttpError extends Error {
  status: number;
  constructor(status: number, url: string) {
    super(status === 429 ? "The provider is rate limiting this browser (HTTP 429). Try again in a minute." : `HTTP ${status} from ${new URL(url).hostname}`);
    this.status = status;
  }
}
