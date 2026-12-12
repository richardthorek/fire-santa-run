/**
 * Open the realtime WebSocket described by a /api/negotiate response.
 *
 * Callers request negotiate with `tokenTransport=protocol`. For privileged
 * roles (broadcaster/editor) the server then returns the signed token as a
 * separate field instead of in the URL, and we offer it in the
 * Sec-WebSocket-Protocol header (`[protocol, token]`) — browsers cannot set an
 * Authorization header on a WebSocket, and a URL query string lands in ingress
 * access logs. An older server ignores `tokenTransport` and returns a URL with
 * `?token=` embedded and no `token` field; we then just open that URL.
 *
 * The token is short-lived and single-use, so every (re)connect must call
 * negotiate again rather than reuse a previous response.
 */
export interface NegotiateResponse {
  url: string;
  token?: string;
  protocol?: string;
}

/** Query-string suffix asking negotiate to return the token out-of-band. */
export const TOKEN_TRANSPORT_PARAM = 'tokenTransport=protocol';

export function openRealtimeSocket(negotiated: NegotiateResponse): WebSocket {
  if (negotiated.token && negotiated.protocol) {
    return new WebSocket(negotiated.url, [negotiated.protocol, negotiated.token]);
  }
  return new WebSocket(negotiated.url);
}
