export function matchAnchor(bytes: Buffer, signature: Buffer) {
  if (!signature.length) return { startByte: -1, actual: 0 };
  const startByte = bytes.indexOf(signature);
  let actual = 0;
  for (let offset = startByte; offset !== -1; offset = bytes.indexOf(signature, offset + 1)) {
    actual++;
  }
  return { startByte, actual };
}
