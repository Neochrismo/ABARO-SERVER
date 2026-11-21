import test from "node:test";
import assert from "node:assert/strict";
import { captureContentType } from "../src/lib/capture-content-type.js";

test("camera format parameters normalize to supported containers without allowing other formats", () => {
  for (const [input, expected] of [
    ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4"],
    ["video/webm;codecs=vp8,opus", "video/webm"],
    [" VIDEO/MP4 ; codecs=avc1", "video/mp4"],
    ["image/jpeg", "image/jpeg"],
  ])
    assert.equal(captureContentType.parse(input), expected);
  for (const value of [
    "video/quicktime",
    "image/png",
    "video/mp4evil",
    "application/octet-stream",
    "",
    null,
    {},
    undefined,
  ]) {
    const result = captureContentType.safeParse(value);
    assert.equal(result.success, false);
    assert.match(
      result.error.issues[0].message,
      /saved captures have been kept/,
    );
  }
});
