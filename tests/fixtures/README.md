# Verification video fixture

`verification-synthetic.webm` is a generated six-second green frame with a
silent audio track (128 × 128 pixels). It contains no person or identity data.
It replaces a fabricated WebM header so verification tests exercise an actual
container with the required video and audio streams.

The application uses the platform binary provided by
`@ffprobe-installer/ffprobe`, or an explicit `FFPROBE_PATH` override. A test
environment must permit Node to start this binary. An `EPERM` process error is
an environment restriction and must not be worked around by disabling video
validation.
