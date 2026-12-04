export interface DecodedLogFrame {
  stream: 'stdout' | 'stderr' | 'tty';
  text: string;
}

/**
 * Decodes Docker's multiplexed container log stream (8-byte header: [type,0,0,0,size_uint32_be])
 * or returns plain UTF-8 text when `isTty` is true or payload does not start with valid frames.
 */
export function decodeDockerLogStream(buffer: Buffer, isTty: boolean = false): string {
  if (buffer.length === 0) return '';
  if (isTty) {
    return buffer.toString('utf8');
  }

  const chunks: string[] = [];
  let offset = 0;

  while (offset + 8 <= buffer.length) {
    const streamType = buffer[offset]!;
    const pad1 = buffer[offset + 1]!;
    const pad2 = buffer[offset + 2]!;
    const pad3 = buffer[offset + 3]!;
    const frameLength = buffer.readUInt32BE(offset + 4);

    // Valid Docker multiplexed frame headers have streamType in [0, 1, 2] and three zero pad bytes.
    const looksLikeHeader =
      (streamType === 0 || streamType === 1 || streamType === 2) &&
      pad1 === 0 &&
      pad2 === 0 &&
      pad3 === 0;

    if (!looksLikeHeader) {
      if (offset === 0) {
        // Fallback: non-multiplexed plain stream
        return buffer.toString('utf8');
      }
      // Trailing unframed bytes
      chunks.push(buffer.subarray(offset).toString('utf8'));
      break;
    }

    const payloadStart = offset + 8;
    const payloadEnd = Math.min(buffer.length, payloadStart + frameLength);
    if (payloadEnd > payloadStart) {
      chunks.push(buffer.subarray(payloadStart, payloadEnd).toString('utf8'));
    }

    offset = payloadStart + frameLength;
    if (payloadEnd < payloadStart + frameLength) {
      // Partial frame at end of stream; decoded available prefix cleanly
      break;
    }
  }

  if (offset === 0 && buffer.length < 8) {
    return buffer.toString('utf8');
  }

  return chunks.join('');
}
