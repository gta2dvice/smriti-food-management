import test from 'node:test';
import assert from 'node:assert/strict';
import { getFoodImageDimensions, optimizeFoodImage } from './foodImageOptimizer.js';

test('food image thumbnail dimensions fit the target edge without upscaling', () => {
  assert.deepEqual(getFoodImageDimensions(2400, 1800), { width: 960, height: 720 });
  assert.deepEqual(getFoodImageDimensions(640, 480), { width: 640, height: 480 });
  assert.equal(getFoodImageDimensions(0, 400), null);
});

test('image optimization safely returns the original file outside a browser canvas environment', async () => {
  const image = { name: 'meal.jpg', size: 20_000, type: 'image/jpeg' };
  assert.equal(await optimizeFoodImage(image), image);
});
