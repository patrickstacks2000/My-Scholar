import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeBase64Pcm16ToFloat32,
  downsampleTo16kHz,
  encodePcm16ToBase64,
  float32ToInt16Pcm,
} from './liveAudio';

test('float32ToInt16Pcm clamps values outside [-1, 1]', () => {
  const input = new Float32Array([-1.8, -1, 0, 1, 1.8]);
  const int16 = float32ToInt16Pcm(input);
  assert.equal(int16[0], -32768);
  assert.equal(int16[1], -32768);
  assert.equal(int16[2], 0);
  assert.equal(int16[3], 32767);
  assert.equal(int16[4], 32767);
});

test('encodePcm16ToBase64 and decodeBase64Pcm16ToFloat32 round-trip cleanly', () => {
  const original = new Float32Array([0, 0.25, -0.5, 0.75, -0.9]);
  const b64 = encodePcm16ToBase64(original);
  const decoded = decodeBase64Pcm16ToFloat32(b64);

  assert.equal(decoded.length, original.length);
  for (let i = 0; i < original.length; i += 1) {
    assert.ok(Math.abs(decoded[i] - original[i]) < 0.001);
  }
});

test('downsampleTo16kHz downsamples 48kHz buffers by 3x and preserves 16kHz buffers', () => {
  const exact16k = new Float32Array([0.1, 0.2, 0.3]);
  assert.equal(downsampleTo16kHz(exact16k, 16000), exact16k);

  const input48k = new Float32Array(480);
  input48k.fill(0.5);
  const downsampled = downsampleTo16kHz(input48k, 48000);
  assert.equal(downsampled.length, 160);
  assert.ok(Math.abs(downsampled[0] - 0.5) < 0.0001);
});
