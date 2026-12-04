export async function resolve(specifier, context, nextResolve) {
  const q = typeof specifier === 'string' ? specifier.indexOf('?') : -1;
  if (q !== -1) specifier = specifier.slice(0, q);
  return nextResolve(specifier, context);
}
