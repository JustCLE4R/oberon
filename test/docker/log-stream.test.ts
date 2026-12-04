import { describe, expect, it } from 'vitest';
import { decodeDockerLogStream } from '../../src/docker/log-stream.js';

function makeFrame(streamType: 1 | 2, text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const header = Buffer.alloc(8);
  header[0] = streamType;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

describe('decodeDockerLogStream', () => {
  it('decodes multiplexed stdout and stderr frames', () => {
    const buf = Buffer.concat([
      makeFrame(1, 'hello stdout\n'),
      makeFrame(2, 'oops stderr\n'),
      makeFrame(1, 'more stdout\n'),
    ]);
    expect(decodeDockerLogStream(buf, false)).toBe('hello stdout\noops stderr\nmore stdout\n');
  });

  it('handles partial trailing frame without crashing', () => {
    const first = makeFrame(1, 'complete line\n');
    const second = makeFrame(2, 'truncated line here');
    const partial = Buffer.concat([first, second.subarray(0, second.length - 5)]);
    expect(decodeDockerLogStream(partial, false)).toBe('complete line\ntruncated line');
  });

  it('handles TTY plain streams', () => {
    const tty = Buffer.from('plain tty line 1\r\nplain tty line 2\r\n', 'utf8');
    expect(decodeDockerLogStream(tty, true)).toBe('plain tty line 1\r\nplain tty line 2\r\n');
  });
});
