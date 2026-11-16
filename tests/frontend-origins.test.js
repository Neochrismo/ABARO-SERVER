import test from 'node:test';
import assert from 'node:assert/strict';
import { frontendOrigins } from '../src/lib/frontend-origins.js';
const interfaces = { wifi: [{ family:'IPv4',internal:false,address:'192.168.1.143' }], other:[{family:'IPv4',internal:false,address:'203.0.113.2'}] };
test('mobile development origins are exact private laptop addresses', () => {
  const origins = frontendOrigins({ NODE_ENV:'development' },interfaces);
  assert(origins.includes('http://192.168.1.143:5173'));
  assert(origins.includes('https://192.168.1.143:5173'));
  assert(!origins.includes('http://192.168.1.144:5173'));
  assert(!origins.includes('http://203.0.113.2:5173'));
});
test('production does not automatically trust LAN origins', () => {
  assert.deepEqual(frontendOrigins({NODE_ENV:'production',FRONTEND_ORIGINS:'https://nostra.example'},interfaces),['https://nostra.example']);
});
