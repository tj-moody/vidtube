# vidtube

My youtube clone project to go beyond CRUD apps - originally a static site on
tjmoody.com, now moved here. Deployment TBD.

## Upload end-to-end test

With the local Compose `server`, `db`, and `aws` services running:

```sh
cd server
E2E_DB_URL='postgres://tj:YOUR_PASSWORD@localhost:5432/vidtube?sslmode=disable' \
  go test -tags=e2e ./e2e -count=1 -v
```

Requires Go and the running local stack; no additional test dependencies.
Set `E2E_DB_URL` to your local database connection URL (URL-encode special
characters in the password). The default fixture is
`test_videos/sample-5s-360p.mp4`; sample videos are local and gitignored.
Set `E2E_VIDEO_PATH` to an absolute path to select another MP4.
The existing database must have the `videos.status` column, and LocalStack's
upload bucket, notification, queue, and CORS configuration must be initialized.

The Go test creates a temporary author, requests a presigned URL, checks that the
pending video is hidden, checks CORS, uploads the file, compares the stored bytes,
and waits for the real SQS consumer to mark the video ready and expose it in the
API. It checks CORS for `http://localhost:5173`; set `E2E_ORIGIN` to check port 8000
instead. It uses the local API on port 8080 and LocalStack on port 4566.

Ordinary `go test ./...` excludes this test; `-count=1` prevents cached E2E results.
The test fails with setup instructions if `E2E_DB_URL` or the sample is missing.
It removes only its own test user, video, and object using `t.Cleanup`, including failures.
It does not purge or consume the shared queue. A forced kill may require manual
cleanup. This tests the backend upload flow and CORS responses, not the React UI,
video decoding, or an explicit assertion that SQS deletion succeeded.
