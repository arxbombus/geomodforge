import type { documentLease } from "./renderer-roles.js";

type request = { url: string; method: string };

export function roleProtocol(
  find: (
    url: string,
    method: string,
  ) =>
    | {
        bytes: Uint8Array;
        mime: string;
        document: documentLease;
      }
    | undefined,
) {
  return {
    allow(request: request, document: documentLease | undefined) {
      return !!document && find(request.url, request.method)?.document === document;
    },
    serve(request: request) {
      const role = find(request.url, request.method);
      return (
        role && {
          bytes: Uint8Array.from(role.bytes),
          headers: {
            "Access-Control-Allow-Origin": "null",
            "Content-Type": role.mime,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        }
      );
    },
  };
}
