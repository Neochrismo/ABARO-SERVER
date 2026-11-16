import test from 'node:test';
import assert from 'node:assert/strict';
import {mediaRange} from '../src/lib/media-range.js';
test('media ranges support Safari-style prefix, suffix and beyond-EOF requests',()=>{
 assert.deepEqual(mediaRange('bytes=0-99999',100),{start:0,end:99,partial:true});
 assert.deepEqual(mediaRange('bytes=-20',100),{start:80,end:99,partial:true});
 assert.deepEqual(mediaRange('bytes=20-',100),{start:20,end:99,partial:true});
 assert.equal(mediaRange('bytes=100-',100),null);assert.equal(mediaRange('bytes=-0',100),null);assert.equal(mediaRange('bytes=50-10',100),null);assert.equal(mediaRange('bytes=0-1,3-4',100),null);
});
