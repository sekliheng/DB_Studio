/** Identity of a compared object in selection sets. */
export const diffKey = (i: { type: string; name: string }) => `${i.type}\u0000${i.name}`;
