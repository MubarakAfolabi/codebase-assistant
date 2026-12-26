// The browser makes up a random id and sends it as X-Session-Id. It is not a login: it only keeps
// one visitor's repositories separate from another's, so it must be long and unguessable.
export const isValidSessionId = (id) =>
  typeof id === "string" && /^[A-Za-z0-9-]{16,64}$/.test(id);
