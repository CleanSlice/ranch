// What `socket.io-client` is on the server (RANCH-46): nothing to connect.
//
// The live feeds (the chat channel here, the activity feed in the agent slice)
// open only in the browser. But their modules are imported by pages the server
// now renders, and in Node `socket.io-client` loads its Node transport, which
// needs the `ws` package. The production image did not carry `ws`, and every
// server-rendered page answered 500 (v0.3.145). Aliasing the package to this
// file in the server build (`nitro.alias` in this slice's nuxt.config) keeps
// the socket stack out of the server entirely, whatever the install layout.
//
// Reaching `io` on the server is a bug in the caller: say so loudly.
export function io() {
  throw new Error('socket.io-client is browser-only; a live feed was opened during server rendering');
}

export const Manager = io;
export const Socket = io;
export default io;
