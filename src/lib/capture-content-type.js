import { z } from "zod";

export function normalizeCaptureContentType(value) {
  if (typeof value !== "string") return value;
  return value.split(";", 1)[0].trim().toLowerCase();
}

export const captureContentType = z.preprocess(
  normalizeCaptureContentType,
  z.enum(["image/jpeg", "video/webm", "video/mp4"], {
    error:
      "This recording format is not supported. Use a live JPEG photo, MP4 video or WebM video. Your saved captures have been kept.",
  }),
);
